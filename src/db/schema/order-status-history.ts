import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import { ordersTable } from './orders.ts';

export const orderStatusHistoryTable = sqliteTable(
  'order_status_history',
  {
    id: integer().primaryKey({ autoIncrement: true }),
    orderId: integer('order_id')
      .notNull()
      .references(() => ordersTable.id, { onDelete: 'cascade' }),
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    changedAt: integer('changed_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    check(
      'order_status_history_from_status_valid',
      sql`${table.fromStatus} IS NULL OR ${table.fromStatus} IN ('PENDING_CONFIRMATION', 'PREPARING', 'PENDING_DELIVERY', 'PENDING_PAYMENT', 'SETTLED')`
    ),
    check(
      'order_status_history_to_status_valid',
      sql`${table.toStatus} IN ('PENDING_CONFIRMATION', 'PREPARING', 'PENDING_DELIVERY', 'PENDING_PAYMENT', 'SETTLED')`
    ),
    index('order_status_history_order_id_idx').on(table.orderId),
    index('order_status_history_changed_at_idx').on(table.changedAt),
  ]
);
