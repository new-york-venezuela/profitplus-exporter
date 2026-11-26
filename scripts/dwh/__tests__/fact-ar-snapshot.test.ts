import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import sql from 'mssql';
import { runDwhMigrations, dwhDatabaseName } from '../../migrate-dwh';

// Runs against a dedicated throwaway database, never the real local/shared
// DWH_AlimentosNY -- afterAll drops this database unconditionally, which
// would otherwise wipe a real dev DWH someone else migrated/loaded.
// dwhDatabaseName() reads DW_NAME, so setting it before calling
// runDwhMigrations() routes every migrate-dwh.ts call in this file at the
// throwaway DB instead.
process.env.DW_NAME = `DWH_AlimentosNY_Test_fact_ar_snapshot_${Date.now()}`;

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

describe('Fact_AR_Snapshot', () => {
  let pool: sql.ConnectionPool;
  let erpPool: sql.ConnectionPool;

  beforeAll(async () => {
    await runDwhMigrations();
    pool = await new sql.ConnectionPool(testConfig(dwhDatabaseName())).connect();
    erpPool = await new sql.ConnectionPool(testConfig(process.env.DB_NAME!)).connect();
    await pool.request().execute('dwh.Load_Dim_Currency');
    await pool.request().execute('dwh.Load_Dim_Customer');
  }, 60_000);

  afterAll(async () => {
    await pool.close();
    await erpPool.close();
    const masterPool = await new sql.ConnectionPool(testConfig('master')).connect();
    await masterPool.request().query(`
      ALTER DATABASE [${dwhDatabaseName()}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
      DROP DATABASE [${dwhDatabaseName()}];
    `);
    await masterPool.close();
  });

  test('snapshots every open, non-voided document whose customer exists in dimensions', async () => {
    await pool.request().input('SnapshotDate', sql.Date, new Date('2026-08-25')).execute('dwh.Snapshot_Fact_AR');

    const erpCount = await erpPool.request().query(`
      SELECT COUNT(*) AS total
      FROM saDocumentoVenta d
      INNER JOIN saCliente c ON RTRIM(c.co_cli) = RTRIM(d.co_cli)
      WHERE ISNULL(d.anulado, 0) = 0 AND d.saldo <> 0
    `);
    const dwhCount = await pool.request().query(`SELECT COUNT(*) AS total FROM fact.Fact_AR_Snapshot WHERE SnapshotDateKey = 20260825`);
    expect(dwhCount.recordset[0].total).toBe(erpCount.recordset[0].total);
  });

  test('credit notes are flagged IsCreditNote=1 and excluded from normal aging buckets', async () => {
    await pool.request().input('SnapshotDate', sql.Date, new Date('2026-08-25')).execute('dwh.Snapshot_Fact_AR');

    const creditNoteRows = await pool.request().query(`
      SELECT AgingBucket, IsCreditNote FROM fact.Fact_AR_Snapshot
      WHERE SnapshotDateKey = 20260825 AND IsCreditNote = 1
    `);
    for (const row of creditNoteRows.recordset) {
      expect(row.AgingBucket).toBe('N/A');
    }
  });

  test('re-snapshotting the same date replaces rather than duplicates', async () => {
    await pool.request().input('SnapshotDate', sql.Date, new Date('2026-08-25')).execute('dwh.Snapshot_Fact_AR');
    const firstCount = await pool.request().query(`SELECT COUNT(*) AS total FROM fact.Fact_AR_Snapshot WHERE SnapshotDateKey = 20260825`);

    await pool.request().input('SnapshotDate', sql.Date, new Date('2026-08-25')).execute('dwh.Snapshot_Fact_AR');
    const secondCount = await pool.request().query(`SELECT COUNT(*) AS total FROM fact.Fact_AR_Snapshot WHERE SnapshotDateKey = 20260825`);

    expect(secondCount.recordset[0].total).toBe(firstCount.recordset[0].total);
  });

  test('two different snapshot dates coexist independently', async () => {
    await pool.request().input('SnapshotDate', sql.Date, new Date('2026-08-24')).execute('dwh.Snapshot_Fact_AR');
    await pool.request().input('SnapshotDate', sql.Date, new Date('2026-08-25')).execute('dwh.Snapshot_Fact_AR');

    const bothDates = await pool.request().query(`
      SELECT DISTINCT SnapshotDateKey FROM fact.Fact_AR_Snapshot WHERE SnapshotDateKey IN (20260824, 20260825)
    `);
    expect(bothDates.recordset.length).toBe(2);
  });
  describe('subtotal / IVA / retención columns', () => {
    beforeAll(async () => {
      await pool.request().execute('dwh.Load_Dim_SalesRep');
      await pool.request().execute('dwh.Load_Fact_Collections');
      await pool.request().input('SnapshotDate', sql.Date, new Date('2026-08-26')).execute('dwh.Snapshot_Fact_AR');
    }, 120_000);

    test('FACT rows of every customer: subtotal + IVA equals the ERP total_neto', async () => {
      const erp = await erpPool.request().query(`
        SELECT RTRIM(nro_doc) AS n, CAST(total_neto AS decimal(18,2)) AS total, CAST(monto_imp AS decimal(18,2)) AS vat
        FROM saDocumentoVenta WHERE RTRIM(co_tipo_doc) = 'FACT'
      `);
      const byNumber = new Map<string, { total: number; vat: number }>(erp.recordset.map(r => [r.n, r]));
      const rows = await pool.request().query(`
        SELECT RTRIM(a.InvoiceNumber) AS n, a.Subtotal, a.VatAmount
        FROM fact.Fact_AR_Snapshot a JOIN dim.Dim_DocumentType dt ON dt.DocumentTypeKey = a.DocumentTypeKey
        WHERE a.SnapshotDateKey = 20260826 AND RTRIM(dt.DocumentTypeCode) = 'FACT'
      `);
      expect(rows.recordset.length).toBeGreaterThan(0);
      for (const r of rows.recordset) {
        expect(r.Subtotal).not.toBeNull();
        expect(Math.abs(r.Subtotal + r.VatAmount - byNumber.get(r.n)!.total)).toBeLessThan(0.011);
      }
    });

    test('every row carries the document issue date (InvoiceDate) from the ERP', async () => {
      const erp = await erpPool.request().query(`
        SELECT RTRIM(nro_doc) AS n, CONVERT(char(10), fec_emis, 23) AS d FROM saDocumentoVenta WHERE RTRIM(co_tipo_doc) = 'FACT'
      `);
      const byNumber = new Map<string, string>(erp.recordset.map(r => [r.n, r.d]));
      const rows = await pool.request().query(`
        SELECT RTRIM(a.InvoiceNumber) AS n, CONVERT(char(10), a.InvoiceDate, 23) AS d
        FROM fact.Fact_AR_Snapshot a JOIN dim.Dim_DocumentType dt ON dt.DocumentTypeKey = a.DocumentTypeKey
        WHERE a.SnapshotDateKey = 20260826 AND RTRIM(dt.DocumentTypeCode) = 'FACT'
      `);
      expect(rows.recordset.length).toBeGreaterThan(0);
      for (const r of rows.recordset) expect(r.d).toBe(byNumber.get(r.n)!);
    });

    test('agents get expected = 75% of IVA and received = the live ERP retención sum', async () => {
      const erp = await erpPool.request().query(`
        SELECT RTRIM(x.nro_doc) AS n, SUM(x.monto_retencion_iva) AS s
        FROM saCobroDocReng x JOIN saCobro cb ON cb.cob_num = x.cob_num AND ISNULL(cb.anulado, 0) = 0
        WHERE RTRIM(x.co_tipo_doc) = 'FACT' GROUP BY RTRIM(x.nro_doc)
      `);
      const received = new Map<string, number>(erp.recordset.map(r => [r.n, r.s]));
      const rows = await pool.request().query(`
        SELECT RTRIM(a.InvoiceNumber) AS n, a.VatAmount, a.ExpectedRetention, a.RetentionReceived
        FROM fact.Fact_AR_Snapshot a
        JOIN dim.Dim_Customer c ON c.CustomerKey = a.CustomerKey AND c.IsRetentionAgent = 1
        JOIN dim.Dim_DocumentType dt ON dt.DocumentTypeKey = a.DocumentTypeKey AND RTRIM(dt.DocumentTypeCode) = 'FACT'
        WHERE a.SnapshotDateKey = 20260826
      `);
      expect(rows.recordset.length).toBeGreaterThan(0);
      for (const r of rows.recordset) {
        expect(r.ExpectedRetention).not.toBeNull();
        expect(Math.abs(r.ExpectedRetention - Math.round(r.VatAmount * 75) / 100)).toBeLessThan(0.011);
        expect(Math.abs(r.RetentionReceived - (received.get(r.n) ?? 0))).toBeLessThan(0.011);
      }
    });

    test('non-agent FACT rows and every non-FACT row have NULL retención columns', async () => {
      const bad = await pool.request().query(`
        SELECT COUNT(*) AS bad
        FROM fact.Fact_AR_Snapshot a
        JOIN dim.Dim_Customer c ON c.CustomerKey = a.CustomerKey
        LEFT JOIN dim.Dim_DocumentType dt ON dt.DocumentTypeKey = a.DocumentTypeKey
        WHERE a.SnapshotDateKey = 20260826
          AND (c.IsRetentionAgent = 0 OR RTRIM(ISNULL(dt.DocumentTypeCode, '')) <> 'FACT')
          AND (a.ExpectedRetention IS NOT NULL OR a.RetentionReceived IS NOT NULL)
      `);
      expect(bad.recordset[0].bad).toBe(0);
    });

    test('non-FACT rows have NULL subtotal and IVA too', async () => {
      const bad = await pool.request().query(`
        SELECT COUNT(*) AS bad
        FROM fact.Fact_AR_Snapshot a
        LEFT JOIN dim.Dim_DocumentType dt ON dt.DocumentTypeKey = a.DocumentTypeKey
        WHERE a.SnapshotDateKey = 20260826 AND RTRIM(ISNULL(dt.DocumentTypeCode, '')) <> 'FACT'
          AND (a.Subtotal IS NOT NULL OR a.VatAmount IS NOT NULL)
      `);
      expect(bad.recordset[0].bad).toBe(0);
    });

    test('0048 backfills InvoiceDate on snapshots taken before it, and is idempotent', async () => {
      await pool.request().query(`UPDATE fact.Fact_AR_Snapshot SET InvoiceDate = NULL WHERE SnapshotDateKey = 20260826`);
      const script = await Bun.file(new URL('../../../migrations/dwh/0048_backfill_ar_snapshot_invoice_date.sql', import.meta.url)).text();
      for (const batch of script.split(/^GO\s*$/m).filter(b => b.trim())) await pool.request().batch(batch);
      const erp = await erpPool.request().query(`
        SELECT RTRIM(nro_doc) AS n, CONVERT(char(10), fec_emis, 23) AS d FROM saDocumentoVenta WHERE RTRIM(co_tipo_doc) = 'FACT'
      `);
      const byNumber = new Map<string, string>(erp.recordset.map(r => [r.n, r.d]));
      const rows = await pool.request().query(`
        SELECT RTRIM(a.InvoiceNumber) AS n, CONVERT(char(10), a.InvoiceDate, 23) AS d
        FROM fact.Fact_AR_Snapshot a JOIN dim.Dim_DocumentType dt ON dt.DocumentTypeKey = a.DocumentTypeKey
        WHERE a.SnapshotDateKey = 20260826 AND RTRIM(dt.DocumentTypeCode) = 'FACT'
      `);
      expect(rows.recordset.length).toBeGreaterThan(0);
      for (const r of rows.recordset) expect(r.d).toBe(byNumber.get(r.n)!);
      const left = await pool.request().query(`SELECT COUNT(*) AS n FROM fact.Fact_AR_Snapshot WHERE SnapshotDateKey = 20260826 AND InvoiceDate IS NULL`);
      expect(left.recordset[0].n).toBe(0);
    });

    test('RetentionReceived follows the live ERP cobros even when Fact_Collections is stale', async () => {
      const pick = await pool.request().query(`
        SELECT TOP 1 RTRIM(a.InvoiceNumber) AS n
        FROM fact.Fact_AR_Snapshot a
        JOIN dim.Dim_Customer c ON c.CustomerKey = a.CustomerKey AND c.IsRetentionAgent = 1
        WHERE a.SnapshotDateKey = 20260826 AND a.RetentionReceived > 0
      `);
      const invoice: string = pick.recordset[0].n;
      // Simulate a cobro posted in the ERP after the last incremental load.
      await pool.request().input('n', sql.VarChar, invoice).query(`
        UPDATE fact.Fact_Collections SET RetentionIVAAmount = 0 WHERE RTRIM(InvoiceNumber) = @n
      `);
      await pool.request().input('SnapshotDate', sql.Date, new Date('2026-08-27')).execute('dwh.Snapshot_Fact_AR');
      const dwh = await pool.request().input('n', sql.VarChar, invoice).query(`
        SELECT RetentionReceived FROM fact.Fact_AR_Snapshot WHERE SnapshotDateKey = 20260827 AND RTRIM(InvoiceNumber) = @n
      `);
      const erp = await erpPool.request().input('n', sql.VarChar, invoice).query(`
        SELECT ISNULL(SUM(x.monto_retencion_iva), 0) AS s
        FROM saCobroDocReng x JOIN saCobro cb ON cb.cob_num = x.cob_num AND ISNULL(cb.anulado, 0) = 0
        WHERE RTRIM(x.co_tipo_doc) = 'FACT' AND RTRIM(x.nro_doc) = @n
      `);
      expect(erp.recordset[0].s).toBeGreaterThan(0);
      expect(Math.abs(dwh.recordset[0].RetentionReceived - erp.recordset[0].s)).toBeLessThan(0.011);
    });
  });
});
