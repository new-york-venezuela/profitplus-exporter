import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import sql from 'mssql';
import { runDwhMigrations, dwhDatabaseName } from '../../migrate-dwh';

// Throwaway database, dropped in afterAll (same harness as fact-ar-snapshot.test.ts).
process.env.DW_NAME = `DWH_AlimentosNY_Test_invoice_retention_${Date.now()}`;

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

describe('Fact_Invoice_Retention', () => {
  let pool: sql.ConnectionPool;
  let erpPool: sql.ConnectionPool;

  beforeAll(async () => {
    await runDwhMigrations();
    pool = await new sql.ConnectionPool(testConfig(dwhDatabaseName())).connect();
    erpPool = await new sql.ConnectionPool(testConfig(process.env.DB_NAME!)).connect();
    for (const p of ['Load_Dim_Currency', 'Load_Dim_Customer', 'Load_Dim_SalesRep', 'Load_Fact_Collections', 'Load_Fact_Invoice_Retention']) {
      await pool.request().execute(`dwh.${p}`);
    }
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

  test('one row per non-voided FACT of a retention agent in the dimension', async () => {
    const erp = await erpPool.request().query(`
      SELECT COUNT(*) AS total
      FROM saDocumentoVenta d
      INNER JOIN saCliente c ON RTRIM(c.co_cli) = RTRIM(d.co_cli)
      WHERE RTRIM(d.co_tipo_doc) = 'FACT' AND ISNULL(d.anulado, 0) = 0 AND ISNULL(c.contribu_e, 0) = 1
    `);
    const dwh = await pool.request().query(`SELECT COUNT(*) AS total FROM fact.Fact_Invoice_Retention`);
    expect(dwh.recordset[0].total).toBe(erp.recordset[0].total);
    expect(dwh.recordset[0].total).toBeGreaterThan(0);
  });

  test('subtotal + IVA equals total_neto and expected retención is 75% of IVA', async () => {
    const erp = await erpPool.request().query(`
      SELECT RTRIM(nro_doc) AS n, CAST(total_neto AS decimal(18,2)) AS total, CAST(monto_imp AS decimal(18,2)) AS vat
      FROM saDocumentoVenta WHERE RTRIM(co_tipo_doc) = 'FACT' AND ISNULL(anulado, 0) = 0
    `);
    const byNumber = new Map<string, { total: number; vat: number }>(erp.recordset.map(r => [r.n, r]));
    const dwh = await pool.request().query(`
      SELECT TOP 200 RTRIM(InvoiceNumber) AS n, Subtotal, VatAmount, ExpectedRetention FROM fact.Fact_Invoice_Retention
    `);
    for (const r of dwh.recordset) {
      expect(Math.abs(r.Subtotal + r.VatAmount - byNumber.get(r.n)!.total)).toBeLessThan(0.011);
      expect(Math.abs(r.ExpectedRetention - Math.round(r.VatAmount * 75) / 100)).toBeLessThan(0.011);
    }
  });

  test('retención received equals the Fact_Collections sum for the invoice, dated by the cobro', async () => {
    const r = await pool.request().query(`
      SELECT COUNT(*) AS bad FROM fact.Fact_Invoice_Retention fir
      CROSS APPLY (
        SELECT ISNULL(SUM(fc.RetentionIVAAmount), 0) AS s,
               MAX(CASE WHEN fc.RetentionIVAAmount > 0 THEN fc.DateKey END) AS lastKey
        FROM fact.Fact_Collections fc
        JOIN dim.Dim_DocumentType dt ON dt.DocumentTypeKey = fc.InvoiceDocumentTypeKey AND RTRIM(dt.DocumentTypeCode) = 'FACT'
        WHERE fc.IsVoided = 0 AND RTRIM(fc.InvoiceNumber) = RTRIM(fir.InvoiceNumber)
      ) x
      WHERE ABS(fir.RetentionReceived - x.s) > 0.011 OR ISNULL(fir.LastRetentionDateKey, 0) <> ISNULL(x.lastKey, 0)
    `);
    expect(r.recordset[0].bad).toBe(0);
  });

  test('deadline is the last day of the invoice month', async () => {
    const r = await pool.request().query(`
      SELECT COUNT(*) AS bad FROM fact.Fact_Invoice_Retention
      WHERE DeadlineDateKey <> CONVERT(int, FORMAT(EOMONTH(CAST(CAST(InvoiceDateKey AS varchar(8)) AS date)), 'yyyyMMdd'))
    `);
    expect(r.recordset[0].bad).toBe(0);
  });

  test('re-running the load is idempotent', async () => {
    const before = await pool.request().query(`SELECT COUNT(*) AS n, SUM(RetentionReceived) AS s FROM fact.Fact_Invoice_Retention`);
    await pool.request().execute('dwh.Load_Fact_Invoice_Retention');
    const after = await pool.request().query(`SELECT COUNT(*) AS n, SUM(RetentionReceived) AS s FROM fact.Fact_Invoice_Retention`);
    expect(after.recordset[0].n).toBe(before.recordset[0].n);
    expect(after.recordset[0].s).toBe(before.recordset[0].s);
  });
});
