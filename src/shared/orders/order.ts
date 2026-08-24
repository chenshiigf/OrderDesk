import type { ExcelOrderPreview, ExcelOrderPreviewFields, ExcelTemplateProfile } from '../excel/excel.ts';

export const ORDER_STATUS_VALUES = [
  'PENDING_CONFIRMATION',
  'PREPARING',
  'PENDING_DELIVERY',
  'PENDING_PAYMENT',
  'SETTLED',
] as const;

export type OrderStatus = (typeof ORDER_STATUS_VALUES)[number];

export const ORDER_DEBT_DAYS_VALUES = [7, 15, 30, 60] as const;

export type OrderDebtDaysFilter = (typeof ORDER_DEBT_DAYS_VALUES)[number];

export const ORDER_TRANSACTION_TYPE_VALUES = ['PAYMENT', 'DEDUCTION'] as const;

export type OrderTransactionType = (typeof ORDER_TRANSACTION_TYPE_VALUES)[number];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING_CONFIRMATION: '待确认',
  PREPARING: '备货中',
  PENDING_DELIVERY: '待送货',
  PENDING_PAYMENT: '待收款',
  SETTLED: '已结清',
};

export interface OrderListFilters {
  status?: OrderStatus;
  search?: string;
  today?: string;
  debtDaysMin?: OrderDebtDaysFilter;
}

export interface OrderDateDisplayInput {
  orderDate: string;
  deliveryDate: string | null;
  status: OrderStatus;
  dueAmountFen: number;
}

export interface OrderDateDisplay {
  displayDate: string;
  orderDateDisplay: string;
  deliveryDateDisplay: string;
  ageDays: number | null;
  debtDays: number | null;
}

export interface OrderListItem {
  id: number;
  customerName: string;
  orderDate: string;
  deliveryDate: string | null;
  totalBoxes: number;
  totalAmountFen: number;
  status: OrderStatus;
  note: string | null;
  excelPath: string;
  excelFilename: string;
  excelFileExists: boolean;
  paidAmountFen: number;
  deductionAmountFen: number;
  receivableAmountFen: number;
  dueAmountFen: number;
  displayDate: string;
  orderDateDisplay: string;
  deliveryDateDisplay: string;
  ageDays: number | null;
  debtDays: number | null;
}

export type OrderStatusCounts = Record<OrderStatus | 'all', number>;

export interface OrderListResponse {
  orders: OrderListItem[];
  counts: OrderStatusCounts;
}

export interface OrderTransactionView {
  id: number;
  orderId: number;
  type: OrderTransactionType;
  amountFen: number;
  note: string | null;
  createdAt: Date;
}

export interface OrderDetailsView extends OrderListItem {
  transactions: OrderTransactionView[];
}

export interface OrderRecordView {
  id: number;
  customerName: string;
  orderDate: string;
  deliveryDate: string | null;
  totalBoxes: number;
  totalAmountFen: number;
  status: OrderStatus;
  note: string | null;
  excelPath: string;
  excelFilename: string;
  excelPathKey: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderSnapshotView {
  order: OrderRecordView;
  transactions: OrderTransactionView[];
  balance: OrderBalance;
}

export interface CreateOrderFromPreviewRequest {
  preview: ExcelOrderPreview;
  note?: string | null;
}

export interface DeleteOrderRequest {
  orderId: number;
}

export interface UpdateOrderDetailsRequest {
  orderId: number;
  customerName: string;
  orderDate: string;
  totalBoxes: number;
  totalAmountFen: number;
}

export interface UpdateOrderNoteRequest {
  orderId: number;
  note: string | null;
}

export interface UpdateOrderStatusRequest {
  orderId: number;
  status: OrderStatus;
  deliveryDate?: string | null;
}

export interface ConfirmOrderDeliveryRequest {
  orderId: number;
  deliveryDate: string;
}

export interface RecordOrderTransactionRequest {
  orderId: number;
  type: OrderTransactionType;
  amountFen: number;
  note?: string | null;
}

export interface DeleteOrderTransactionRequest {
  transactionId: number;
}

export interface PreviewOrderExcelSyncRequest {
  orderId: number;
  profile?: ExcelTemplateProfile;
}

export interface ConfirmOrderExcelSyncRequest {
  orderId: number;
  expectedOld: ExcelOrderPreviewFields;
  profile?: ExcelTemplateProfile;
}

export type RelocateOrderExcelResponse =
  | { status: 'cancelled'; oldPath: string }
  | {
      status: 'relocated';
      oldPath: string;
      order: OrderDetailsView;
    };

export interface OrderBalanceTransaction {
  type: OrderTransactionType;
  amountFen: number;
}

export interface OrderBalance {
  paidFen: number;
  deductionsFen: number;
  receivableFen: number;
  dueFen: number;
}

function assertSafeInteger(value: number, field: string) {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${field} must be a safe integer`);
  }
}

export function isOrderStatus(value: string): value is OrderStatus {
  return (ORDER_STATUS_VALUES as readonly string[]).includes(value);
}

export function isOrderFinancialAmountVisible(status: OrderStatus) {
  return status === 'PENDING_PAYMENT' || status === 'SETTLED';
}

export function isOrderTransactionType(
  value: string
): value is OrderTransactionType {
  return (ORDER_TRANSACTION_TYPE_VALUES as readonly string[]).includes(value);
}

export function calculateOrderBalance(
  totalAmountFen: number,
  transactions: readonly OrderBalanceTransaction[]
): OrderBalance {
  assertSafeInteger(totalAmountFen, 'total_amount_fen');
  if (totalAmountFen < 0) {
    throw new Error('total_amount_fen must be non-negative');
  }

  let paidFen = 0;
  let deductionsFen = 0;
  for (const transaction of transactions) {
    if (!isOrderTransactionType(transaction.type)) {
      throw new Error('Invalid order transaction type');
    }
    assertSafeInteger(transaction.amountFen, 'amount_fen');
    if (transaction.amountFen <= 0) {
      throw new Error('amount_fen must be greater than zero');
    }
    if (transaction.type === 'PAYMENT') {
      paidFen += transaction.amountFen;
    } else {
      deductionsFen += transaction.amountFen;
    }
    assertSafeInteger(paidFen, 'paid_fen');
    assertSafeInteger(deductionsFen, 'deductions_fen');
  }

  const receivableFen = Math.max(totalAmountFen - deductionsFen, 0);
  const dueFen = Math.max(receivableFen - paidFen, 0);
  return { paidFen, deductionsFen, receivableFen, dueFen };
}

export const shouldConfirmOrderAmountEdit = (
  currentAmountFen: number,
  nextAmountFen: number,
  transactionCount: number
) => transactionCount > 0 && currentAmountFen !== nextAmountFen;

function parseDateText(value: string, field = 'date') {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new Error(`${field} must use YYYY-MM-DD format`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12) {
    throw new Error(`${field} is not a valid calendar date`);
  }
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][
    month - 1
  ];
  if (day < 1 || day > daysInMonth) {
    throw new Error(`${field} is not a valid calendar date`);
  }
  return { year, month, day };
}

export function assertValidLocalDate(value: string, field = 'date') {
  parseDateText(value, field);
}

function civilDayNumber(value: string) {
  const { year, month, day } = parseDateText(value);
  const adjustedYear = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(adjustedYear / 400);
  const yearOfEra = adjustedYear - era * 400;
  const monthPrime = month + (month > 2 ? -3 : 9);
  const dayOfYear = Math.floor((153 * monthPrime + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 +
    Math.floor(yearOfEra / 4) -
    Math.floor(yearOfEra / 100) +
    dayOfYear;
  return era * 146097 + dayOfEra;
}

export function daysBetweenLocalDates(startDate: string, endDate: string) {
  return civilDayNumber(endDate) - civilDayNumber(startDate);
}

export function localDateText(date = new Date()) {
  return `${date.getFullYear().toString().padStart(4, '0')}-${(date.getMonth() + 1)
    .toString()
    .padStart(2, '0')}-${date.getDate().toString().padStart(2, '0')}`;
}

export function formatFenCurrency(amountFen: number) {
  assertSafeInteger(amountFen, 'amount_fen');
  if (amountFen < 0) {
    throw new Error('amount_fen must be non-negative');
  }
  const yuan = Math.floor(amountFen / 100);
  const fen = amountFen % 100;
  return `¥${yuan.toLocaleString('en-US')}.${fen.toString().padStart(2, '0')}`;
}

export function parseYuanAmountFen(value: string) {
  if (typeof value !== 'string') {
    throw new Error('金额必须是数字');
  }
  const text = value.trim().replace(/^[￥¥]\s*/, '').replace(/,/g, '');
  if (!/^(?:0|\d+)(?:\.\d{1,2})?$/.test(text)) {
    throw new Error('金额必须是非负数字，最多两位小数');
  }
  const [yuanText, fenText = ''] = text.split('.');
  const amountFen = BigInt(yuanText) * 100n + BigInt(fenText.padEnd(2, '0') || '0');
  if (amountFen > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('金额过大');
  }
  return Number(amountFen);
}

export function formatOrderDateDisplay(
  input: OrderDateDisplayInput,
  today = localDateText()
): OrderDateDisplay {
  assertValidLocalDate(input.orderDate, 'order_date');
  assertValidLocalDate(today, 'today');
  if (input.deliveryDate !== null) {
    assertValidLocalDate(input.deliveryDate, 'delivery_date');
  }

  const orderMmdd = input.orderDate.slice(5);
  const ageDays = Math.max(0, daysBetweenLocalDates(input.orderDate, today));
  const orderDateDisplay = `${orderMmdd} · ${ageDays}天`;
  const shipped = input.deliveryDate !== null;
  if (!shipped) {
    return {
      displayDate: `${orderMmdd} 下单·${ageDays}天`,
      orderDateDisplay,
      deliveryDateDisplay: '—',
      ageDays,
      debtDays: null,
    };
  }

  const deliveryMmdd = input.deliveryDate.slice(5);
  if (input.status !== 'PENDING_PAYMENT' && input.status !== 'SETTLED') {
    return {
      displayDate: `${deliveryMmdd} 出货`,
      orderDateDisplay,
      deliveryDateDisplay: `${deliveryMmdd} · —`,
      ageDays,
      debtDays: null,
    };
  }

  if (input.status === 'SETTLED' || input.dueAmountFen <= 0) {
    return {
      displayDate: `${deliveryMmdd} 出货·已结清`,
      orderDateDisplay,
      deliveryDateDisplay: `${deliveryMmdd} · 已结清`,
      ageDays,
      debtDays: null,
    };
  }

  const debtDays = Math.max(0, daysBetweenLocalDates(input.deliveryDate, today));
  return {
    displayDate: `${deliveryMmdd} 出货·欠${debtDays}天`,
    orderDateDisplay,
    deliveryDateDisplay: `${deliveryMmdd} · 欠${debtDays}天`,
    ageDays,
    debtDays,
  };
}

export function normalizeWindowsPathKey(value: string) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error('excel_path must not be blank');
  }
  const input = value.trim().replaceAll('/', '\\');
  const driveMatch = /^([A-Za-z]:)(\\|$)/.exec(input);
  const isUnc = input.startsWith('\\\\');
  const isRooted = isUnc || Boolean(driveMatch?.[2]) || input.startsWith('\\');

  let prefix = '';
  let rest = input;
  if (isUnc) {
    prefix = '\\\\';
    rest = input.slice(2);
  } else if (driveMatch) {
    prefix = driveMatch[1] + (driveMatch[2] ? '\\' : '');
    rest = input.slice(2 + (driveMatch[2] ? 1 : 0));
  } else if (input.startsWith('\\')) {
    prefix = '\\';
    rest = input.replace(/^\\+/, '');
  }

  const segments: string[] = [];
  for (const segment of rest.split(/\\+/)) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      const previous = segments.at(-1);
      if (previous && previous !== '..') {
        segments.pop();
      } else if (!isRooted) {
        segments.push(segment);
      }
      continue;
    }
    segments.push(segment);
  }

  let normalized = prefix + segments.join('\\');
  if (normalized === '' && !isRooted) {
    normalized = '.';
  } else if (driveMatch && segments.length === 0 && driveMatch[2]) {
    normalized = `${driveMatch[1]}\\`;
  } else if (isUnc && segments.length === 0) {
    normalized = '\\\\';
  }
  const withoutTrailingSeparator =
    normalized.length > 3 ? normalized.replace(/[\\]+$/, '') : normalized;
  return withoutTrailingSeparator.toLowerCase();
}
