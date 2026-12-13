CREATE TABLE `production_plan_items` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`plan_id` integer NOT NULL,
	`sku` text NOT NULL,
	`periods` text NOT NULL,
	`buyers` text NOT NULL,
	`suggested` integer NOT NULL,
	`final` integer NOT NULL,
	`error` real,
	FOREIGN KEY (`plan_id`) REFERENCES `production_plans`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `production_plan_items_unique` ON `production_plan_items` (`plan_id`,`sku`);--> statement-breakpoint
ALTER TABLE `production_plans` ADD `period_dates` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `production_plans` ADD `opportunities` text DEFAULT '[]' NOT NULL;