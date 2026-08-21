import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const ordersTable = sqliteTable(
  'orders',
  {
    id: integer().primaryKey({ autoIncrement: true }),
    customerName: text('customer_name').notNull(),
    orderDate: text('order_date').notNull(),
    deliveryDate: text('delivery_date'),
    totalBoxes: integer('total_boxes').notNull(),
    totalAmountFen: integer('total_amount_fen').notNull(),
    status: text('status').notNull().default('PENDING_CONFIRMATION'),
    note: text('note'),
    excelPath: text('excel_path').notNull(),
    excelFilename: text('excel_filename').notNull(),
    excelPathKey: text('excel_path_key').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    check('orders_customer_name_not_blank', sql`length(trim(${table.customerName})) > 0`),
    check(
      'orders_order_date_format',
      sql`${table.orderDate} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`
    ),
    check(
      'orders_delivery_date_format',
      sql`${table.deliveryDate} IS NULL OR ${table.deliveryDate} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`
    ),
    check('orders_total_boxes_non_negative', sql`${table.totalBoxes} >= 0`),
    check('orders_total_amount_fen_non_negative', sql`${table.totalAmountFen} >= 0`),
    check(
      'orders_status_valid',
      sql`${table.status} IN ('PENDING_CONFIRMATION', 'PREPARING', 'PENDING_DELIVERY', 'PENDING_PAYMENT', 'SETTLED')`
    ),
    index('orders_customer_name_idx').on(table.customerName),
    index('orders_status_idx').on(table.status),
    index('orders_order_date_idx').on(table.orderDate),
    index('orders_delivery_date_idx').on(table.deliveryDate),
    uniqueIndex('orders_excel_path_key_unique').on(table.excelPathKey),
  ]
);

