import { and, asc, desc, eq, like, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { OrderDatabase, OrderSnapshot } from './order-core.ts';
import {
  createOrder,
  getOrderSnapshot,
  isOrderExcelPathKeyUsed,
  setOrderStatus,
  updateOrderExcelFile,
  updateOrderNote as updateOrderNoteCore,
} from './order-core.ts';
import {
  checkExcelFile,
  normalizeExcelPath,
  relocateExcelFile,
} from './excel-file-service.ts';
import type { ExcelFileSystem } from './excel-file-service.ts';
import type { ExcelFileSelection, ExcelOrderPreview } from '../shared/excel.ts';
import {
  calculateOrderBalance,
  formatOrderDateDisplay,
  isOrderStatus,
  localDateText,
  type OrderListFilters,
  type OrderListItem,
  type OrderListResponse,
  type OrderStatus,
  type OrderStatusCounts,
} from '../shared/order.ts';
import { ordersTable } from '../db/schema/orders.ts';
import { orderTransactionsTable } from '../db/schema/order-transactions.ts';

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

function buildConditions(filters: OrderListFilters, includeStatus: boolean) {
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
  if (includeStatus && filters.status) {
    conditions.push(eq(ordersTable.status, filters.status));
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

export function listOrders(
  db: OrderDatabase,
  filters: OrderListFilters = {}
): OrderListResponse {
  const searchWhere = buildConditions(filters, false);
  const statusCounts = db
    .select({
      status: ordersTable.status,
      count: sql<number>`count(*)`,
    })
    .from(ordersTable)
    .where(searchWhere)
    .groupBy(ordersTable.status)
    .all();
  const counts = emptyCounts();
  for (const row of statusCounts) {
    if (isOrderStatus(row.status)) {
      counts[row.status] = Number(row.count);
      counts.all += Number(row.count);
    }
  }

  const orders = db
    .select()
    .from(ordersTable)
    .where(buildConditions(filters, true))
    .orderBy(desc(ordersTable.orderDate), desc(ordersTable.id))
    .all();
  const byOrder = transactionsByOrder(db);
  const today = getToday(filters);
  return {
    orders: orders.map((order) =>
      toOrderListItem(order, byOrder.get(order.id) ?? [], today)
    ),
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
  if (!Array.isArray(preview.errors) || preview.errors.length > 0) {
    throw new Error('Cannot create order from an invalid Excel preview');
  }
  if (
    preview.customerName === null ||
    preview.orderDate === null ||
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
    customerName: preview.customerName,
    orderDate: preview.orderDate,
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

export function updateOrderStatus(
  db: OrderDatabase,
  input: UpdateOrderStatusOptions,
  today = localDateText()
) {
  setOrderStatus(db, input);
  return getOrder(db, input.orderId, today);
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
