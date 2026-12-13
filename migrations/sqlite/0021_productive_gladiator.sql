CREATE TABLE `production_order_numbers` (
	`number` integer PRIMARY KEY NOT NULL
);--> statement-breakpoint
INSERT INTO `production_order_numbers` (`number`) SELECT `order_number` FROM `production_plans` WHERE `order_number` IS NOT NULL;
