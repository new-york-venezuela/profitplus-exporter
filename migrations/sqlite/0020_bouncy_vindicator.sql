-- Orders made with the per-customer screens keep their totals before those tables go.
INSERT INTO `production_plan_items` (`plan_id`, `sku`, `periods`, `buyers`, `suggested`, `final`)
SELECT `plan_id`, `sku`, '[]', '[]', SUM(`suggested`), SUM(`final`) FROM `production_plan_lines` GROUP BY `plan_id`, `sku`;--> statement-breakpoint
DROP TABLE `production_plan_customers`;--> statement-breakpoint
DROP TABLE `production_plan_lines`;--> statement-breakpoint
ALTER TABLE `production_plans` DROP COLUMN `errors`;--> statement-breakpoint
ALTER TABLE `production_plans` DROP COLUMN `chains`;