import { describe, test, expect, beforeAll } from 'bun:test';
import { Database } from 'bun:sqlite';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import { migrate } from 'drizzle-orm/bun-sqlite/migrator';
import * as schema from '@/lib/db/schema';
import { hasProductionAccess } from '@/lib/production/access';

const db = drizzle(new Database(':memory:'), { schema });
beforeAll(() => { migrate(db, { migrationsFolder: './migrations/sqlite' }); });

describe('hasProductionAccess', () => {
  test('admin yes; user only with the production grant', async () => {
    const id = db.insert(schema.users).values({ email: 'u@example.com', name: 'u', passwordHash: 'x', role: 'user', createdAt: 1 })
      .returning({ id: schema.users.id }).get()!.id;
    expect(await hasProductionAccess(db, '999', 'admin')).toBe(true);
    db.insert(schema.userModules).values({ userId: id, module: 'dwh' }).run();
    expect(await hasProductionAccess(db, String(id), 'user')).toBe(false);
    db.insert(schema.userModules).values({ userId: id, module: 'production' }).run();
    expect(await hasProductionAccess(db, String(id), 'user')).toBe(true);
  });
});
