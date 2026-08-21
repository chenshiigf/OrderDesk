CREATE TABLE `orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`customer_name` text NOT NULL,
	`order_date` text NOT NULL,
	`delivery_date` text,
	`total_boxes` integer NOT NULL,
	`total_amount_fen` integer NOT NULL,
	`status` text DEFAULT 'PENDING_CONFIRMATION' NOT NULL,
	`note` text,
	`excel_path` text NOT NULL,
	`excel_filename` text NOT NULL,
	`excel_path_key` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT "orders_customer_name_not_blank" CHECK(length(trim("orders"."customer_name")) > 0),
	CONSTRAINT "orders_order_date_format" CHECK("orders"."order_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
	CONSTRAINT "orders_delivery_date_format" CHECK("orders"."delivery_date" IS NULL OR "orders"."delivery_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
	CONSTRAINT "orders_total_boxes_non_negative" CHECK("orders"."total_boxes" >= 0),
	CONSTRAINT "orders_total_amount_fen_non_negative" CHECK("orders"."total_amount_fen" >= 0),
	CONSTRAINT "orders_status_valid" CHECK("orders"."status" IN ('PENDING_CONFIRMATION', 'PREPARING', 'PENDING_DELIVERY', 'PENDING_PAYMENT', 'SETTLED'))
);
--> statement-breakpoint
CREATE INDEX `orders_customer_name_idx` ON `orders` (`customer_name`);--> statement-breakpoint
CREATE INDEX `orders_status_idx` ON `orders` (`status`);--> statement-breakpoint
CREATE INDEX `orders_order_date_idx` ON `orders` (`order_date`);--> statement-breakpoint
CREATE INDEX `orders_delivery_date_idx` ON `orders` (`delivery_date`);--> statement-breakpoint
CREATE UNIQUE INDEX `orders_excel_path_key_unique` ON `orders` (`excel_path_key`);--> statement-breakpoint
CREATE TABLE `order_transactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` integer NOT NULL,
	`type` text NOT NULL,
	`amount_fen` integer NOT NULL,
	`note` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "order_transactions_type_valid" CHECK("order_transactions"."type" IN ('PAYMENT', 'DEDUCTION')),
	CONSTRAINT "order_transactions_amount_positive" CHECK("order_transactions"."amount_fen" > 0)
);
--> statement-breakpoint
CREATE INDEX `order_transactions_order_id_idx` ON `order_transactions` (`order_id`);--> statement-breakpoint
CREATE INDEX `order_transactions_created_at_idx` ON `order_transactions` (`created_at`);--> statement-breakpoint
CREATE TABLE `order_status_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` integer NOT NULL,
	`from_status` text,
	`to_status` text NOT NULL,
	`changed_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "order_status_history_from_status_valid" CHECK("order_status_history"."from_status" IS NULL OR "order_status_history"."from_status" IN ('PENDING_CONFIRMATION', 'PREPARING', 'PENDING_DELIVERY', 'PENDING_PAYMENT', 'SETTLED')),
	CONSTRAINT "order_status_history_to_status_valid" CHECK("order_status_history"."to_status" IN ('PENDING_CONFIRMATION', 'PREPARING', 'PENDING_DELIVERY', 'PENDING_PAYMENT', 'SETTLED'))
);
--> statement-breakpoint
CREATE INDEX `order_status_history_order_id_idx` ON `order_status_history` (`order_id`);--> statement-breakpoint
CREATE INDEX `order_status_history_changed_at_idx` ON `order_status_history` (`changed_at`);