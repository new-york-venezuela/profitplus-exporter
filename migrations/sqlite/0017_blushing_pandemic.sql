CREATE TABLE `production_plan_customers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`plan_id` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`seller_name` text NOT NULL,
	`context` text NOT NULL,
	`reviewed` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`plan_id`) REFERENCES `production_plans`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `production_plan_customers_unique` ON `production_plan_customers` (`plan_id`,`code`);--> statement-breakpoint
CREATE TABLE `production_plan_flags` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`plan_id` integer NOT NULL,
	`customer_code` text NOT NULL,
	`sku` text NOT NULL,
	FOREIGN KEY (`plan_id`) REFERENCES `production_plans`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `production_plan_flags_unique` ON `production_plan_flags` (`plan_id`,`customer_code`,`sku`);--> statement-breakpoint
CREATE TABLE `production_plan_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`plan_id` integer NOT NULL,
	`line_type` text NOT NULL,
	`customer_code` text NOT NULL,
	`sku` text NOT NULL,
	`delivery_date` text NOT NULL,
	`suggested` integer NOT NULL,
	`final` integer NOT NULL,
	FOREIGN KEY (`plan_id`) REFERENCES `production_plans`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `production_plan_lines_unique` ON `production_plan_lines` (`plan_id`,`line_type`,`customer_code`,`sku`,`delivery_date`);--> statement-breakpoint
CREATE TABLE `production_plans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`bake_date` text NOT NULL,
	`delivery_dates` text NOT NULL,
	`skus` text NOT NULL,
	`errors` text NOT NULL,
	`chains` text NOT NULL,
	`data_through` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`order_number` integer,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`approved_by` text,
	`approved_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `production_plans_bake_date_unique` ON `production_plans` (`bake_date`);--> statement-breakpoint
CREATE UNIQUE INDEX `production_plans_order_number_unique` ON `production_plans` (`order_number`);--> statement-breakpoint
CREATE TABLE `production_skus` (
	`code` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL
);
