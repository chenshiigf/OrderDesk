import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import { ordersTable } from './orders.ts';

export const orderTransactionsTable = sqliteTable(
  'order_transactions',
  {
    id: integer().primaryKey({ autoIncrement: true }),
    orderId: integer('order_id')
      .notNull()
      .references(() => ordersTable.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    amountFen: integer('amount_fen').notNull(),
    note: text('note'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    check(
      'order_transactions_type_valid',
      sql`${table.type} IN ('PAYMENT', 'DEDUCTION')`
    ),
    check('order_transactions_amount_positive', sql`${table.amountFen} > 0`),
    index('order_transactions_order_id_idx').on(table.orderId),
    index('order_transactions_created_at_idx').on(table.createdAt),
  ]
);
