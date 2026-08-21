import { win32 as windowsPath } from 'node:path';

export const ORDER_STATUS_VALUES = [
  'PENDING_CONFIRMATION',
  'PREPARING',
  'PENDING_DELIVERY',
  'PENDING_PAYMENT',
  'SETTLED',
] as const;

export type OrderStatus = (typeof ORDER_STATUS_VALUES)[number];

export const ORDER_TRANSACTION_TYPE_VALUES = ['PAYMENT', 'DEDUCTION'] as const;

export type OrderTransactionType = (typeof ORDER_TRANSACTION_TYPE_VALUES)[number];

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

export function normalizeWindowsPathKey(value: string) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error('excel_path must not be blank');
  }
  const normalized = windowsPath.normalize(value.trim());
  const withoutTrailingSeparator =
    normalized.length > 3 ? normalized.replace(/[\\]+$/, '') : normalized;
  return withoutTrailingSeparator.toLowerCase();
}

