import { describe, test, expect } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readdirSync, readFileSync } from 'node:fs';

/** Applies the migrations one by one, inside a transaction as the app's migrator does, with foreign keys on. */
function apply(db: Database, from: string, to: string) {
  for (const file of readdirSync('./migrations/sqlite').filter(f => f.endsWith('.sql')).sort()) {
    const n = file.slice(0, 4);
    if (n < from || n > to) continue;
    db.transaction(() => {
      for (const statement of readFileSync(`./migrations/sqlite/${file}`, 'utf8').split('--> statement-breakpoint')) {
        if (statement.trim()) db.exec(statement);
      }
    })();
  }
}

describe('moving to one quantity per product', () => {
  test('orders made with the earlier screens keep their totals and marks', () => {
    const db = new Database(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    apply(db, '0000', '0018');
    db.exec(`INSERT INTO production_plans (id, bake_date, delivery_dates, skus, errors, chains, data_through, status, order_number, created_by, created_at)
      VALUES (1, '2026-12-14', '[]', '[]', '{}', '[]', '2026-12-11', 'approved', 1, 'Ana', 1)`);
    db.exec(`INSERT INTO production_plan_lines (plan_id, line_type, customer_code, sku, delivery_date, suggested, final) VALUES
      (1, 'regular', 'C1', 'A', '2026-12-15', 4, 5), (1, 'otros', '', 'A', '2026-12-16', 2, 3)`);
    db.exec(`INSERT INTO production_plan_flags (plan_id, customer_code, sku) VALUES (1, 'C1', 'A')`);
    apply(db, '0019', '9999');
    expect(db.query('SELECT sku, suggested, final FROM production_plan_items').all()).toEqual([{ sku: 'A', suggested: 6, final: 8 }]);
    expect(db.query('SELECT COUNT(*) AS n FROM production_plan_flags').get()).toEqual({ n: 1 });
    expect(db.query('SELECT order_number AS n FROM production_plans').get()).toEqual({ n: 1 });
    expect(db.query('SELECT number FROM production_order_numbers').all()).toEqual([{ number: 1 }]);
  });
});
