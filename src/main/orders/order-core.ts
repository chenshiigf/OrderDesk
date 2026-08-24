import { asc, eq } from 'drizzle-orm';
import type Database from 'better-sqlite3';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { isAbsolute as nativeIsAbsolute, win32 as windowsPath } from 'node:path';
import { ordersTable } from '../../db/schema/orders.ts';
import { orderStatusHistoryTable } from '../../db/schema/order-status-history.ts';
import { orderTransactionsTable } from '../../db/schema/order-transactions.ts';
import {
  assertValidLocalDate,
  calculateOrderBalance,
  isOrderStatus,
  isOrderTransactionType,
  normalizeWindowsPathKey,
  type OrderBalance,
  type OrderStatus,
  type OrderTransactionType,
} from '../../shared/orders/order.ts';

export type OrderDatabase = BetterSQLite3Database<Record<string, never>> & {
  $client: Database.Database;
};

type OrderExecutor = Pick<
  OrderDatabase,
  'select' | 'insert' | 'update' | 'delete'
>;

export type OrderRecord = typeof ordersTable.$inferSelect;
export type OrderTransactionRecord =
  typeof orderTransactionsTable.$inferSelect;

export interface OrderSnapshot {
  order: OrderRecord;
  transactions: OrderTransactionRecord[];
  balance: OrderBalance;
}

export interface CreateOrderInput {
  customerName: string;
  orderDate: string;
  deliveryDate?: string | null;
  totalBoxes: number;
  totalAmountFen: number;
  note?: string | null;
  excelPath: string;
  excelFilename: string;
}

export interface RecordOrderTransactionInput {
  orderId: number;
  type: OrderTransactionType;
  amountFen: number;
  note?: string | null;
}

export interface SetOrderStatusInput {
  orderId: number;
  status: OrderStatus;
  deliveryDate?: string | null;
}

export interface ConfirmOrderDeliveryInput {
  orderId: number;
  deliveryDate: string;
}

export interface UpdateOrderFromExcelInput {
  orderId: number;
  customerName: string;
  orderDate: string;
  totalBoxes: number;
  totalAmountFen: number;
}

export type UpdateOrderDetailsInput = UpdateOrderFromExcelInput;

export interface UpdateOrderNoteInput {
  orderId: number;
  note: string | null;
}

export interface UpdateOrderExcelFileInput {
  orderId: number;
  excelPath: string;
  excelFilename: string;
  excelPathKey?: string;
}

function asExecutor(value: unknown) {
  return value as OrderExecutor;
}

function assertNonNegativeInteger(value: number, field: string) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${field} must be a non-negative integer`);
  }
}

function assertPositiveInteger(value: number, field: string) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${field} must be a positive integer`);
  }
}

function assertEditableOrderDetails(
  input: Pick<UpdateOrderDetailsInput, 'customerName' | 'orderDate' | 'totalBoxes' | 'totalAmountFen'>
) {
  if (typeof input.customerName !== 'string' || input.customerName.trim() === '') {
    throw new Error('customer_name must not be blank');
  }
  if (typeof input.orderDate !== 'string') {
    throw new Error('order_date must be text');
  }
  assertValidLocalDate(input.orderDate, 'order_date');
  assertNonNegativeInteger(input.totalBoxes, 'total_boxes');
  assertNonNegativeInteger(input.totalAmountFen, 'total_amount_fen');
}

function getOrder(executor: OrderExecutor, orderId: number) {
  const order = executor
    .select()
    .from(ordersTable)
    .where(eq(ordersTable.id, orderId))
    .get();
  if (!order) {
    throw new Error(`Order ${orderId} not found`);
  }
  return order;
}

function getTransaction(executor: OrderExecutor, transactionId: number) {
  return executor
    .select()
    .from(orderTransactionsTable)
    .where(eq(orderTransactionsTable.id, transactionId))
    .get();
}

function getTransactions(executor: OrderExecutor, orderId: number) {
  return executor
    .select()
    .from(orderTransactionsTable)
    .where(eq(orderTransactionsTable.orderId, orderId))
    .orderBy(asc(orderTransactionsTable.id))
    .all();
}

function balanceFor(order: OrderRecord, transactions: OrderTransactionRecord[]) {
  return calculateOrderBalance(
    order.totalAmountFen,
    transactions.map((transaction) => {
      if (!isOrderTransactionType(transaction.type)) {
        throw new Error(`Invalid transaction type on order ${order.id}`);
      }
      return { type: transaction.type, amountFen: transaction.amountFen };
    })
  );
}

function writeStatusHistory(
  executor: OrderExecutor,
  orderId: number,
  fromStatus: string | null,
  toStatus: string
) {
  if (fromStatus === toStatus) {
    return;
  }
  executor.insert(orderStatusHistoryTable).values({
    orderId,
    fromStatus,
    toStatus,
  }).run();
}

function snapshotFor(
  executor: OrderExecutor,
  order: OrderRecord,
  transactions = getTransactions(executor, order.id)
): OrderSnapshot {
  return {
    order,
    transactions,
    balance: balanceFor(order, transactions),
  };
}

function synchronizeAutomaticStatus(
  executor: OrderExecutor,
  originalOrder: OrderRecord
) {
  let order = originalOrder;
  const transactions = getTransactions(executor, order.id);
  const balance = balanceFor(order, transactions);
  let nextStatus = order.status;

  if (order.deliveryDate !== null && balance.dueFen <= 0) {
    nextStatus = 'SETTLED';
  } else if (
    order.status === 'SETTLED' &&
    order.deliveryDate !== null &&
    balance.dueFen > 0
  ) {
    nextStatus = 'PENDING_PAYMENT';
  }

  if (nextStatus !== order.status) {
    const updated = executor
      .update(ordersTable)
      .set({ status: nextStatus, updatedAt: new Date() })
      .where(eq(ordersTable.id, order.id))
      .returning()
      .get();
    if (!updated) {
      throw new Error(`Order ${order.id} not found`);
    }
    writeStatusHistory(executor, order.id, order.status, nextStatus);
    order = updated;
  }

  return snapshotFor(executor, order, transactions);
}

export function createOrder(
  db: OrderDatabase,
  input: CreateOrderInput
): OrderSnapshot {
  if (typeof input.customerName !== 'string' || input.customerName.trim() === '') {
    throw new Error('customer_name must not be blank');
  }
  assertValidLocalDate(input.orderDate, 'order_date');
  const deliveryDate = input.deliveryDate ?? null;
  if (deliveryDate !== null) {
    assertValidLocalDate(deliveryDate, 'delivery_date');
  }
  assertNonNegativeInteger(input.totalBoxes, 'total_boxes');
  assertNonNegativeInteger(input.totalAmountFen, 'total_amount_fen');
  if (
    typeof input.excelFilename !== 'string' ||
    input.excelFilename.trim() === ''
  ) {
    throw new Error('excel_filename must not be blank');
  }
  const excelPath = input.excelPath.trim();
  if (!windowsPath.isAbsolute(excelPath) && !nativeIsAbsolute(excelPath)) {
    throw new Error('excel_path must be an absolute path');
  }
  const excelPathKey = normalizeWindowsPathKey(excelPath);

  const order = db.transaction((transaction) => {
    const executor = asExecutor(transaction);
    const duplicate = executor
      .select({ id: ordersTable.id })
      .from(ordersTable)
      .where(eq(ordersTable.excelPathKey, excelPathKey))
      .get();
    if (duplicate) {
      throw new Error('An order with this excel path already exists');
    }

    const inserted = executor
      .insert(ordersTable)
      .values({
        customerName: input.customerName.trim(),
        orderDate: input.orderDate,
        deliveryDate,
        totalBoxes: input.totalBoxes,
        totalAmountFen: input.totalAmountFen,
        status: 'PENDING_CONFIRMATION',
        note: input.note ?? null,
        excelPath,
        excelFilename: input.excelFilename,
        excelPathKey,
      })
      .returning()
      .get();
    if (!inserted) {
      throw new Error('Failed to create order');
    }
    writeStatusHistory(
      executor,
      inserted.id,
      null,
      'PENDING_CONFIRMATION'
    );
    return inserted;
  });

  return getOrderSnapshot(db, order.id);
}

export function getOrderSnapshot(
  db: OrderDatabase,
  orderId: number
): OrderSnapshot {
  return snapshotFor(db, getOrder(db, orderId));
}

export function recordOrderTransaction(
  db: OrderDatabase,
  input: RecordOrderTransactionInput
): OrderSnapshot {
  if (!isOrderTransactionType(input.type)) {
    throw new Error('type must be PAYMENT or DEDUCTION');
  }
  assertPositiveInteger(input.amountFen, 'amount_fen');

  return db.transaction((transaction) => {
    const executor = asExecutor(transaction);
    getOrder(executor, input.orderId);
    executor
      .insert(orderTransactionsTable)
      .values({
        orderId: input.orderId,
        type: input.type,
        amountFen: input.amountFen,
        note: input.note ?? null,
      })
      .run();
    return synchronizeAutomaticStatus(executor, getOrder(executor, input.orderId));
  });
}

export function deleteOrderTransaction(
  db: OrderDatabase,
  transactionId: number
): OrderSnapshot {
  return db.transaction((transaction) => {
    const executor = asExecutor(transaction);
    const existing = getTransaction(executor, transactionId);
    if (!existing) {
      throw new Error(`Order transaction ${transactionId} not found`);
    }
    executor
      .delete(orderTransactionsTable)
      .where(eq(orderTransactionsTable.id, transactionId))
      .run();
    return synchronizeAutomaticStatus(executor, getOrder(executor, existing.orderId));
  });
}

export function updateOrderTotalAmount(
  db: OrderDatabase,
  input: { orderId: number; totalAmountFen: number }
): OrderSnapshot {
  assertNonNegativeInteger(input.totalAmountFen, 'total_amount_fen');
  return db.transaction((transaction) => {
    const executor = asExecutor(transaction);
    getOrder(executor, input.orderId);
    const updated = executor
      .update(ordersTable)
      .set({ totalAmountFen: input.totalAmountFen, updatedAt: new Date() })
      .where(eq(ordersTable.id, input.orderId))
      .returning()
      .get();
    if (!updated) {
      throw new Error(`Order ${input.orderId} not found`);
    }
    return synchronizeAutomaticStatus(executor, updated);
  });
}

export function updateOrderFromExcel(
  db: OrderDatabase,
  input: UpdateOrderFromExcelInput
): OrderSnapshot {
  assertEditableOrderDetails(input);

  return db.transaction((transaction) => {
    const executor = asExecutor(transaction);
    const current = getOrder(executor, input.orderId);
    const updated = executor
      .update(ordersTable)
      .set({
        customerName: input.customerName.trim(),
        orderDate: input.orderDate,
        totalBoxes: input.totalBoxes,
        totalAmountFen: input.totalAmountFen,
        updatedAt: new Date(),
      })
      .where(eq(ordersTable.id, current.id))
      .returning()
      .get();
    if (!updated) {
      throw new Error(`Order ${current.id} not found`);
    }
    return synchronizeAutomaticStatus(executor, updated);
  });
}

export function updateOrderDetails(
  db: OrderDatabase,
  input: UpdateOrderDetailsInput
): OrderSnapshot {
  assertEditableOrderDetails(input);

  return db.transaction((transaction) => {
    const executor = asExecutor(transaction);
    const current = getOrder(executor, input.orderId);
    const updated = executor
      .update(ordersTable)
      .set({
        customerName: input.customerName.trim(),
        orderDate: input.orderDate,
        totalBoxes: input.totalBoxes,
        totalAmountFen: input.totalAmountFen,
        updatedAt: new Date(),
      })
      .where(eq(ordersTable.id, current.id))
      .returning()
      .get();
    if (!updated) {
      throw new Error(`Order ${current.id} not found`);
    }
    return snapshotFor(executor, updated);
  });
}

export function updateOrderNote(
  db: OrderDatabase,
  input: UpdateOrderNoteInput
): OrderSnapshot {
  if (!Number.isSafeInteger(input.orderId) || input.orderId <= 0) {
    throw new Error('order_id must be a positive integer');
  }
  if (input.note !== null && typeof input.note !== 'string') {
    throw new Error('note must be text or null');
  }
  const note = input.note?.trim() || null;
  return db.transaction((transaction) => {
    const executor = asExecutor(transaction);
    const current = getOrder(executor, input.orderId);
    const updated = executor
      .update(ordersTable)
      .set({ note, updatedAt: new Date() })
      .where(eq(ordersTable.id, current.id))
      .returning()
      .get();
    if (!updated) {
      throw new Error(`Order ${current.id} not found`);
    }
    return snapshotFor(executor, updated);
  });
}

export function updateOrderExcelFile(
  db: OrderDatabase,
  input: UpdateOrderExcelFileInput
): OrderSnapshot {
  if (!Number.isSafeInteger(input.orderId) || input.orderId <= 0) {
    throw new Error('order_id must be a positive integer');
  }
  if (typeof input.excelPath !== 'string' || input.excelPath.trim() === '') {
    throw new Error('excel_path must not be blank');
  }
  if (typeof input.excelFilename !== 'string' || input.excelFilename.trim() === '') {
    throw new Error('excel_filename must not be blank');
  }
  const excelPath = input.excelPath.trim();
  if (!windowsPath.isAbsolute(excelPath) && !nativeIsAbsolute(excelPath)) {
    throw new Error('excel_path must be an absolute path');
  }
  const excelPathKey = normalizeWindowsPathKey(input.excelPathKey ?? excelPath);

  return db.transaction((transaction) => {
    const executor = asExecutor(transaction);
    const current = getOrder(executor, input.orderId);
    const duplicate = executor
      .select({ id: ordersTable.id })
      .from(ordersTable)
      .where(eq(ordersTable.excelPathKey, excelPathKey))
      .all()
      .find((row) => row.id !== current.id);
    if (duplicate) {
      throw new Error('An order with this excel path already exists');
    }
    const updated = executor
      .update(ordersTable)
      .set({
        excelPath,
        excelFilename: input.excelFilename.trim(),
        excelPathKey,
        updatedAt: new Date(),
      })
      .where(eq(ordersTable.id, current.id))
      .returning()
      .get();
    if (!updated) {
      throw new Error(`Order ${current.id} not found`);
    }
    return snapshotFor(executor, updated);
  });
}

export function setOrderStatus(
  db: OrderDatabase,
  input: SetOrderStatusInput
): OrderSnapshot {
  if (!isOrderStatus(input.status)) {
    throw new Error('Invalid order status');
  }
  if (input.status === 'SETTLED') {
    throw new Error('SETTLED is determined automatically');
  }

  return db.transaction((transaction) => {
    const executor = asExecutor(transaction);
    const current = getOrder(executor, input.orderId);
    const deliveryDate =
      input.deliveryDate === undefined ? current.deliveryDate : input.deliveryDate;
    if (deliveryDate !== null) {
      assertValidLocalDate(deliveryDate, 'delivery_date');
    }
    const transactions = getTransactions(executor, current.id);
    const balance = balanceFor(current, transactions);

    if (input.status === 'PENDING_PAYMENT') {
      if (deliveryDate === null) {
        throw new Error('delivery_date is required for PENDING_PAYMENT');
      }
      if (balance.dueFen <= 0) {
        throw new Error('An order with no due amount must be SETTLED');
      }
    }
    const needsUpdate =
      current.status !== input.status || current.deliveryDate !== deliveryDate;
    if (!needsUpdate) {
      return snapshotFor(executor, current, transactions);
    }

    const updated = executor
      .update(ordersTable)
      .set({
        status: input.status,
        deliveryDate,
        updatedAt: new Date(),
      })
      .where(eq(ordersTable.id, current.id))
      .returning()
      .get();
    if (!updated) {
      throw new Error(`Order ${current.id} not found`);
    }
    writeStatusHistory(executor, current.id, current.status, input.status);
    return snapshotFor(executor, updated, transactions);
  });
}

export function confirmOrderDelivery(
  db: OrderDatabase,
  input: ConfirmOrderDeliveryInput
): OrderSnapshot {
  assertValidLocalDate(input.deliveryDate, 'delivery_date');

  return db.transaction((transaction) => {
    const executor = asExecutor(transaction);
    const current = getOrder(executor, input.orderId);
    if (current.status === 'SETTLED') {
      throw new Error('SETTLED orders cannot be manually moved to PENDING_PAYMENT');
    }

    const needsUpdate =
      current.status !== 'PENDING_PAYMENT' ||
      current.deliveryDate !== input.deliveryDate;
    if (!needsUpdate) {
      return synchronizeAutomaticStatus(executor, current);
    }

    const updated = executor
      .update(ordersTable)
      .set({
        status: 'PENDING_PAYMENT',
        deliveryDate: input.deliveryDate,
        updatedAt: new Date(),
      })
      .where(eq(ordersTable.id, current.id))
      .returning()
      .get();
    if (!updated) {
      throw new Error(`Order ${current.id} not found`);
    }
    writeStatusHistory(executor, current.id, current.status, 'PENDING_PAYMENT');
    return synchronizeAutomaticStatus(executor, updated);
  });
}

export function deleteOrder(db: OrderDatabase, orderId: number) {
  const result = db
    .delete(ordersTable)
    .where(eq(ordersTable.id, orderId))
    .run();
  if (result.changes === 0) {
    throw new Error(`Order ${orderId} not found`);
  }
}

export function isOrderExcelPathKeyUsed(
  db: OrderDatabase,
  pathKey: string,
  excludeOrderId?: number
) {
  const normalizedPathKey = normalizeWindowsPathKey(pathKey);
  const matches = db
    .select({ id: ordersTable.id })
    .from(ordersTable)
    .where(eq(ordersTable.excelPathKey, normalizedPathKey))
    .all();
  return matches.some((order) => order.id !== excludeOrderId);
}
