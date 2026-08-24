import { and, asc, desc, like, or } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type {
  OrderDatabase,
  OrderSnapshot,
  UpdateOrderDetailsInput,
} from './order-core.ts';
import {
  confirmOrderDelivery as confirmOrderDeliveryCore,
  createOrder,
  deleteOrder as deleteOrderCore,
  deleteOrderTransaction as deleteOrderTransactionCore,
  getOrderSnapshot,
  isOrderExcelPathKeyUsed,
  recordOrderTransaction as recordOrderTransactionCore,
  setOrderStatus,
  updateOrderDetails as updateOrderDetailsCore,
  updateOrderFromExcel as updateOrderFromExcelCore,
  updateOrderExcelFile,
  updateOrderNote as updateOrderNoteCore,
} from './order-core.ts';
import {
  checkExcelFile,
  normalizeExcelPath,
  relocateExcelFile,
} from '../excel/excel-file-service.ts';
import type { ExcelFileSystem } from '../excel/excel-file-service.ts';
import { createResyncPreview } from '../excel/excel-resync.ts';
import { PRODUCTION_ORDER_EXCEL_PROFILE } from '../excel/excel-template-profile.ts';
import {
  isExcelFieldRecognitionIssue,
  validateExcelImportPreviewFields,
  type ExcelFileSelection,
  type ExcelOrderPreview,
  type ExcelOrderPreviewFields,
  type ExcelResyncPreview,
  type ExcelTemplateProfile,
} from '../../shared/excel/excel.ts';
import {
  calculateOrderBalance,
  formatOrderDateDisplay,
  isOrderStatus,
  localDateText,
  ORDER_DEBT_DAYS_VALUES,
  type OrderDebtDaysFilter,
  type OrderListFilters,
  type OrderListItem,
  type OrderListResponse,
  type OrderStatus,
  type OrderStatusCounts,
} from '../../shared/orders/order.ts';
import { ordersTable } from '../../db/schema/orders.ts';
import { orderTransactionsTable } from '../../db/schema/order-transactions.ts';

export interface OrderDetails extends OrderListItem {
  transactions: Array<{
    id: number;
    orderId: number;
    type: string;
    amountFen: number;
    note: string | null;
    createdAt: Date;
  }>;
}

export interface CreateOrderFromPreviewOptions {
  preview: ExcelOrderPreview;
  note?: string | null;
}

export interface UpdateOrderStatusOptions {
  orderId: number;
  status: OrderStatus;
  deliveryDate?: string | null;
}

export interface RecordOrderTransactionOptions {
  orderId: number;
  type: 'PAYMENT' | 'DEDUCTION';
  amountFen: number;
  note?: string | null;
}

export interface ConfirmOrderDeliveryOptions {
  orderId: number;
  deliveryDate: string;
}

export interface PreviewOrderExcelSyncOptions {
  orderId: number;
  profile?: ExcelTemplateProfile;
}

export interface ConfirmOrderExcelSyncOptions extends PreviewOrderExcelSyncOptions {
  expectedOld: ExcelOrderPreviewFields;
}

export interface RelocateOrderExcelOptions {
  orderId: number;
  chooseFile: () => Promise<ExcelFileSelection>;
  fileSystem?: ExcelFileSystem;
}

export type RelocateOrderExcelResult =
  | { status: 'cancelled'; oldPath: string }
  | {
      status: 'relocated';
      oldPath: string;
      order: OrderDetails;
    };

function buildConditions(filters: OrderListFilters) {
  const conditions: SQL[] = [];
  const search = filters.search?.trim();
  if (search) {
    const pattern = `%${search}%`;
    const searchCondition = or(
      like(ordersTable.customerName, pattern),
      like(ordersTable.note, pattern)
    );
    if (searchCondition) {
      conditions.push(searchCondition);
    }
  }
  return conditions.length > 0 ? and(...conditions) : undefined;
}

function getToday(filters: OrderListFilters) {
  const today = filters.today ?? localDateText();
  return today;
}

function balanceForOrder(
  order: typeof ordersTable.$inferSelect,
  transactions: Array<typeof orderTransactionsTable.$inferSelect>
) {
  if (!isOrderStatus(order.status)) {
    throw new Error(`Invalid order status on order ${order.id}`);
  }
  return calculateOrderBalance(
    order.totalAmountFen,
    transactions.map((transaction) => ({
      type: transaction.type as 'PAYMENT' | 'DEDUCTION',
      amountFen: transaction.amountFen,
    }))
  );
}

function toOrderListItem(
  order: typeof ordersTable.$inferSelect,
  transactions: Array<typeof orderTransactionsTable.$inferSelect>,
  today: string
): OrderListItem {
  if (!isOrderStatus(order.status)) {
    throw new Error(`Invalid order status on order ${order.id}`);
  }
  const balance = balanceForOrder(order, transactions);
  const dateDisplay = formatOrderDateDisplay(
    {
      orderDate: order.orderDate,
      deliveryDate: order.deliveryDate,
      status: order.status,
      dueAmountFen: balance.dueFen,
    },
    today
  );
  let excelFileExists = false;
  try {
    excelFileExists = checkExcelFile(order.excelPath).exists;
  } catch {
    excelFileExists = false;
  }
  return {
    id: order.id,
    customerName: order.customerName,
    orderDate: order.orderDate,
    deliveryDate: order.deliveryDate,
    totalBoxes: order.totalBoxes,
    totalAmountFen: order.totalAmountFen,
    status: order.status,
    note: order.note,
    excelPath: order.excelPath,
    excelFilename: order.excelFilename,
    excelFileExists,
    paidAmountFen: balance.paidFen,
    deductionAmountFen: balance.deductionsFen,
    receivableAmountFen: balance.receivableFen,
    dueAmountFen: balance.dueFen,
    displayDate: dateDisplay.displayDate,
    orderDateDisplay: dateDisplay.orderDateDisplay,
    deliveryDateDisplay: dateDisplay.deliveryDateDisplay,
    ageDays: dateDisplay.ageDays,
    debtDays: dateDisplay.debtDays,
  };
}

function transactionsByOrder(db: OrderDatabase) {
  const result = new Map<number, Array<typeof orderTransactionsTable.$inferSelect>>();
  const transactions = db
    .select()
    .from(orderTransactionsTable)
    .orderBy(asc(orderTransactionsTable.id))
    .all();
  for (const transaction of transactions) {
    const list = result.get(transaction.orderId) ?? [];
    list.push(transaction);
    result.set(transaction.orderId, list);
  }
  return result;
}

function emptyCounts(): OrderStatusCounts {
  return {
    all: 0,
    PENDING_CONFIRMATION: 0,
    PREPARING: 0,
    PENDING_DELIVERY: 0,
    PENDING_PAYMENT: 0,
    SETTLED: 0,
  };
}

function assertDebtDaysFilter(value: OrderDebtDaysFilter | undefined) {
  if (value !== undefined && !(ORDER_DEBT_DAYS_VALUES as readonly number[]).includes(value)) {
    throw new Error('debt_days_min must be 7, 15, 30, or 60');
  }
}

function passesDebtDaysFilter(order: OrderListItem, threshold: OrderDebtDaysFilter | undefined) {
  if (threshold === undefined) {
    return true;
  }
  return (
    order.deliveryDate !== null &&
    order.dueAmountFen > 0 &&
    order.debtDays !== null &&
    order.debtDays >= threshold
  );
}

export function listOrders(
  db: OrderDatabase,
  filters: OrderListFilters = {}
): OrderListResponse {
  assertDebtDaysFilter(filters.debtDaysMin);
  const counts = emptyCounts();
  const orders = db
    .select()
    .from(ordersTable)
    .where(buildConditions(filters))
    .orderBy(desc(ordersTable.orderDate), desc(ordersTable.id))
    .all();
  const byOrder = transactionsByOrder(db);
  const today = getToday(filters);
  const otherFilters = orders
    .map((order) => toOrderListItem(order, byOrder.get(order.id) ?? [], today))
    .filter((order) => passesDebtDaysFilter(order, filters.debtDaysMin));
  for (const order of otherFilters) {
    counts[order.status] += 1;
    counts.all += 1;
  }
  const visibleOrders = filters.status
    ? otherFilters.filter((order) => order.status === filters.status)
    : otherFilters;
  return {
    orders: visibleOrders,
    counts,
  };
}

export function getOrder(db: OrderDatabase, orderId: number, today = localDateText()): OrderDetails {
  const snapshot = getOrderSnapshot(db, orderId);
  const item = toOrderListItem(snapshot.order, snapshot.transactions, today);
  return {
    ...item,
    transactions: snapshot.transactions,
  };
}

export function createOrderFromPreview(
  db: OrderDatabase,
  options: CreateOrderFromPreviewOptions | ExcelOrderPreview
): OrderSnapshot {
  const preview = 'preview' in options ? options.preview : options;
  const note = 'preview' in options ? options.note : null;
  if (!Array.isArray(preview.errors)) {
    throw new Error('Cannot create order from an invalid Excel preview');
  }
  const blockingErrors = preview.errors.filter(
    (issue) => !isExcelFieldRecognitionIssue(issue)
  );
  if (blockingErrors.length > 0) {
    throw new Error('Cannot create order from an invalid Excel preview');
  }
  const validatedFields = validateExcelImportPreviewFields(preview);
  if (!validatedFields.valid) {
    throw new Error(Object.values(validatedFields.errors).join('；'));
  }
  if (
    preview.totalBoxes === null ||
    preview.totalAmountFen === null
  ) {
    throw new Error('Excel preview is missing required order fields');
  }
  const fileInfo = normalizeExcelPath(preview.sourcePath);
  if (!checkExcelFile(fileInfo.path).exists) {
    throw new Error(`Excel file not found: ${fileInfo.path}`);
  }
  return createOrder(db, {
    customerName: validatedFields.customerName,
    orderDate: validatedFields.orderDate,
    totalBoxes: preview.totalBoxes,
    totalAmountFen: preview.totalAmountFen,
    note: note ?? null,
    excelPath: fileInfo.path,
    excelFilename: fileInfo.filename,
  });
}

export function updateOrderNote(
  db: OrderDatabase,
  input: { orderId: number; note: string | null },
  today = localDateText()
) {
  updateOrderNoteCore(db, input);
  return getOrder(db, input.orderId, today);
}

export function updateOrderDetails(
  db: OrderDatabase,
  input: UpdateOrderDetailsInput,
  today = localDateText()
) {
  updateOrderDetailsCore(db, input);
  return getOrder(db, input.orderId, today);
}

export function updateOrderStatus(
  db: OrderDatabase,
  input: UpdateOrderStatusOptions,
  today = localDateText()
) {
  setOrderStatus(db, input);
  return getOrder(db, input.orderId, today);
}

export function confirmOrderDelivery(
  db: OrderDatabase,
  input: ConfirmOrderDeliveryOptions,
  today = localDateText()
) {
  confirmOrderDeliveryCore(db, input);
  return getOrder(db, input.orderId, today);
}

export function recordOrderTransaction(
  db: OrderDatabase,
  input: RecordOrderTransactionOptions,
  today = localDateText()
) {
  recordOrderTransactionCore(db, input);
  return getOrder(db, input.orderId, today);
}

export function deleteOrderTransaction(
  db: OrderDatabase,
  transactionId: number,
  today = localDateText()
) {
  const snapshot = deleteOrderTransactionCore(db, transactionId);
  return getOrder(db, snapshot.order.id, today);
}

export function deleteOrder(db: OrderDatabase, orderId: number) {
  deleteOrderCore(db, orderId);
  return { deleted: true as const };
}

function orderPreviewFields(order: typeof ordersTable.$inferSelect): ExcelOrderPreviewFields {
  return {
    customerName: order.customerName,
    orderDate: order.orderDate,
    totalBoxes: order.totalBoxes,
    totalAmountFen: order.totalAmountFen,
  };
}

function samePreviewFields(left: ExcelOrderPreviewFields, right: ExcelOrderPreviewFields) {
  return (
    left.customerName === right.customerName &&
    left.orderDate === right.orderDate &&
    left.totalBoxes === right.totalBoxes &&
    left.totalAmountFen === right.totalAmountFen
  );
}

export async function previewOrderExcelSync(
  db: OrderDatabase,
  options: PreviewOrderExcelSyncOptions
): Promise<ExcelResyncPreview> {
  const current = getOrderSnapshot(db, options.orderId).order;
  return createResyncPreview({
    sourcePath: current.excelPath,
    profile: options.profile ?? PRODUCTION_ORDER_EXCEL_PROFILE,
    currentOrder: orderPreviewFields(current),
  });
}

export async function confirmOrderExcelSync(
  db: OrderDatabase,
  options: ConfirmOrderExcelSyncOptions,
  today = localDateText()
) {
  const preview = await previewOrderExcelSync(db, options);
  if (preview.errors.length > 0) {
    throw new Error(preview.errors.map((issue) => issue.message).join('; '));
  }
  if (!samePreviewFields(preview.old, options.expectedOld)) {
    throw new Error('Excel sync preview is stale; please preview again');
  }
  if (
    preview.new.customerName === null ||
    preview.new.orderDate === null ||
    preview.new.totalBoxes === null ||
    preview.new.totalAmountFen === null
  ) {
    throw new Error('Excel preview is missing required order fields');
  }
  if (!preview.hasChanges) {
    return getOrder(db, options.orderId, today);
  }
  updateOrderFromExcelCore(db, {
    orderId: options.orderId,
    customerName: preview.new.customerName,
    orderDate: preview.new.orderDate,
    totalBoxes: preview.new.totalBoxes,
    totalAmountFen: preview.new.totalAmountFen,
  });
  return getOrder(db, options.orderId, today);
}

export async function relocateOrderExcelFile(
  db: OrderDatabase,
  options: RelocateOrderExcelOptions,
  today = localDateText()
): Promise<RelocateOrderExcelResult> {
  const current = getOrderSnapshot(db, options.orderId);
  const relocation = await relocateExcelFile({
    oldPath: current.order.excelPath,
    chooseFile: options.chooseFile,
    fileSystem: options.fileSystem,
    isPathKeyUsed: (pathKey) =>
      isOrderExcelPathKeyUsed(db, pathKey, options.orderId),
  });
  if (relocation.status === 'cancelled') {
    return relocation;
  }
  updateOrderExcelFile(db, {
    orderId: options.orderId,
    excelPath: relocation.path,
    excelFilename: relocation.filename,
    excelPathKey: relocation.pathKey,
  });
  return {
    status: 'relocated',
    oldPath: relocation.oldPath,
    order: getOrder(db, options.orderId, today),
  };
}
