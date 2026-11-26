// Read-only: compares the latest AR snapshot (DWH) with the live ERP for open FACT invoices, split by whether
// the customer is a retention agent (saCliente.contribu_e). Exit 1 when any total differs by more than 0.01.
// Note: the ERP is live and the snapshot is a point in time, so run it right after `bun run dwh:snapshot-load`.
//   bun run cxc:reconcile
import { getPool } from '@/lib/db/mssql';
import { getDwhPool } from '@/lib/db/dwh-mssql';
import { compareTotals, type Groups, type Totals } from '@/lib/cxc/reconcile';

const ERP_SQL = `
  SELECT CAST(ISNULL(c.contribu_e, 0) AS int) AS agent,
         COUNT(*) AS invoices,
         SUM(d.total_neto - d.monto_imp) AS subtotal,
         SUM(d.monto_imp) AS vat,
         SUM(CASE WHEN ISNULL(c.contribu_e, 0) = 1
                  THEN CASE WHEN ROUND(d.monto_imp * 0.75, 2) - ISNULL(r.received, 0) > 0
                            THEN ROUND(d.monto_imp * 0.75, 2) - ISNULL(r.received, 0) ELSE 0 END
                  ELSE 0 END) AS retentionPending
  FROM saDocumentoVenta d
  INNER JOIN saCliente c ON c.co_cli = d.co_cli
  OUTER APPLY (
    SELECT SUM(x.monto_retencion_iva) AS received
    FROM saCobroDocReng x
    INNER JOIN saCobro cb ON cb.cob_num = x.cob_num AND ISNULL(cb.anulado, 0) = 0
    WHERE RTRIM(x.co_tipo_doc) = 'FACT' AND RTRIM(x.nro_doc) = RTRIM(d.nro_doc)
  ) r
  WHERE RTRIM(d.co_tipo_doc) = 'FACT' AND d.saldo <> 0 AND ISNULL(d.anulado, 0) = 0
  GROUP BY CAST(ISNULL(c.contribu_e, 0) AS int)
`;

const DWH_SQL = `
  DECLARE @key int = (SELECT MAX(SnapshotDateKey) FROM fact.Fact_AR_Snapshot);
  SELECT @key AS snapshotDateKey, CAST(c.IsRetentionAgent AS int) AS agent,
         COUNT(*) AS invoices, SUM(a.Subtotal) AS subtotal, SUM(a.VatAmount) AS vat,
         SUM(CASE WHEN c.IsRetentionAgent = 1
                  THEN CASE WHEN a.ExpectedRetention - a.RetentionReceived > 0 THEN a.ExpectedRetention - a.RetentionReceived ELSE 0 END
                  ELSE 0 END) AS retentionPending
  FROM fact.Fact_AR_Snapshot a
  JOIN dim.Dim_Customer c ON c.CustomerKey = a.CustomerKey
  JOIN dim.Dim_DocumentType dt ON dt.DocumentTypeKey = a.DocumentTypeKey AND RTRIM(dt.DocumentTypeCode) = 'FACT'
  WHERE a.SnapshotDateKey = @key AND a.IsCreditNote = 0
  GROUP BY CAST(c.IsRetentionAgent AS int)
`;

const zero = (): Totals => ({ invoices: 0, subtotal: 0, vat: 0, retentionPending: 0 });

function toGroups(rows: Record<string, unknown>[]): Groups {
  const g: Groups = { agent: zero(), nonAgent: zero() };
  for (const r of rows) {
    const target = Number(r.agent) === 1 ? g.agent : g.nonAgent;
    target.invoices = Number(r.invoices);
    target.subtotal = Number(r.subtotal ?? 0);
    target.vat = Number(r.vat ?? 0);
    target.retentionPending = Number(r.retentionPending ?? 0);
  }
  return g;
}

async function main(): Promise<number> {
  const erpPool = await getPool();
  const dwhPool = await getDwhPool();
  const [erp, dwh] = await Promise.all([erpPool.request().query(ERP_SQL), dwhPool.request().query(DWH_SQL)]);
  const key = dwh.recordset[0]?.snapshotDateKey ?? null;
  console.log(`Snapshot DWH: ${key ?? 'ninguno'}`);
  const diffs = compareTotals(toGroups(erp.recordset), toGroups(dwh.recordset), 0.01);
  if (diffs.length === 0) {
    console.log('OK: subtotal, IVA y retención pendiente cuadran con el ERP.');
    return 0;
  }
  for (const d of diffs) console.log(`DIFERENCIA ${d.group}.${d.metric}: ERP ${d.erp} vs DWH ${d.dwh}`);
  return 1;
}

main()
  .then(code => process.exit(code))
  .catch(err => {
    console.error('✗ Error:', err);
    process.exit(1);
  });
