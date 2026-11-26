import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import sql from 'mssql';
import { runDwhMigrations, dwhDatabaseName } from '../../migrate-dwh';

// Throwaway database, dropped in afterAll (same harness as fact-ar-snapshot.test.ts).
process.env.DW_NAME = `DWH_AlimentosNY_Test_retention_agent_${Date.now()}`;

function testConfig(database: string): sql.config {
  return {
    server: process.env.DW_SERVER ?? process.env.DB_SERVER!,
    port: parseInt(process.env.DW_PORT ?? process.env.DB_PORT ?? '1433'),
    database,
    user: process.env.DW_USER ?? process.env.DB_USER!,
    password: process.env.DW_PASSWORD ?? process.env.DB_PASSWORD!,
    options: {
      encrypt: (process.env.DW_ENCRYPT ?? process.env.DB_ENCRYPT) === 'true',
      trustServerCertificate: (process.env.DW_TRUST_SERVER_CERT ?? process.env.DB_TRUST_SERVER_CERT) !== 'false',
    },
  };
}

describe('Dim_Customer.IsRetentionAgent', () => {
  let pool: sql.ConnectionPool;
  let erpPool: sql.ConnectionPool;

  beforeAll(async () => {
    await runDwhMigrations();
    pool = await new sql.ConnectionPool(testConfig(dwhDatabaseName())).connect();
    erpPool = await new sql.ConnectionPool(testConfig(process.env.DB_NAME!)).connect();
    await pool.request().execute('dwh.Load_Dim_Customer');
  }, 600_000);

  afterAll(async () => {
    await pool?.close();
    await erpPool?.close();
    const masterPool = await new sql.ConnectionPool(testConfig('master')).connect();
    await masterPool.request().query(`
      ALTER DATABASE [${dwhDatabaseName()}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
      DROP DATABASE [${dwhDatabaseName()}];
    `);
    await masterPool.close();
  });

  test('current rows mirror saCliente.contribu_e, not contrib', async () => {
    const erp = await erpPool.request().query(`
      SELECT RTRIM(co_cli) AS code, CAST(ISNULL(contribu_e, 0) AS int) AS agent FROM saCliente
    `);
    const expected = new Map<string, number>(erp.recordset.map(r => [r.code as string, r.agent as number]));
    const dwh = await pool.request().query(`
      SELECT RTRIM(CustomerCode) AS code, CAST(IsRetentionAgent AS int) AS agent
      FROM dim.Dim_Customer WHERE IsCurrent = 1
    `);
    expect(dwh.recordset.length).toBeGreaterThan(0);
    for (const r of dwh.recordset) expect(r.agent).toBe(expected.get(r.code) ?? 0);
    expect(dwh.recordset.some(r => r.agent === 1)).toBe(true);
  });

  test('agents are a strict subset of IsSpecialTaxpayer when the ERP has contrib-only customers', async () => {
    const r = await pool.request().query(`
      SELECT
        SUM(CASE WHEN IsRetentionAgent = 1 AND IsSpecialTaxpayer = 0 THEN 1 ELSE 0 END) AS agentNotContrib,
        SUM(CASE WHEN IsSpecialTaxpayer = 1 AND IsRetentionAgent = 0 THEN 1 ELSE 0 END) AS contribOnly
      FROM dim.Dim_Customer WHERE IsCurrent = 1
    `);
    expect(r.recordset[0].agentNotContrib).toBe(0);
  });
});
