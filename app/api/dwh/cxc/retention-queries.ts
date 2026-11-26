import { bucketKeyExpr, buildDateWhereClause, getDimensionSpec, type Dimension } from '@/app/api/dwh/lib/query-builder';
import type { BucketMode } from '@/app/(app)/analitica/lib/granularity';

// USD rate of the INVOICE date (not the snapshot date): subtotal, IVA and retención are valued as the ERP shows
// them per invoice, so a total matches the sum of its invoices. NULL = no rate that day ("Sin datos").
const INVOICE_RATE_JOIN = `LEFT JOIN fact.Fact_ExchangeRate fx ON fx.DateKey = CONVERT(int, FORMAT(a.InvoiceDate, 'yyyyMMdd'))
    AND fx.CurrencyKey = (SELECT CurrencyKey FROM dim.Dim_Currency WHERE RTRIM(CurrencyCode) = 'USD')`;

// Open FACT documents of the latest snapshot with their subtotal / IVA / retención columns.
// Credit notes and other document types are not part of the retención view.
export const OPEN_FACT_ROWS_QUERY = `
  SELECT a.OutstandingBalance AS Saldo, a.Subtotal, a.VatAmount, a.RetentionReceived,
    CAST(c.IsRetentionAgent AS int) AS IsAgent,
    CONVERT(char(10), a.InvoiceDate, 23) AS InvoiceDate,
    NULLIF(fx.RateSell, 0) AS Rate
  FROM fact.Fact_AR_Snapshot a
  ${INVOICE_RATE_JOIN}
  JOIN dim.Dim_Customer c ON c.CustomerKey = a.CustomerKey
  JOIN dim.Dim_DocumentType dt ON dt.DocumentTypeKey = a.DocumentTypeKey AND RTRIM(dt.DocumentTypeCode) = 'FACT'
  WHERE a.SnapshotDateKey = @snapshotDateKey AND a.IsCreditNote = 0
`;

// Retención timeliness by the day the retención was registered (its LAST registration), bucketed like the page's
// Día / Semana / Mes selector: invoices whose retención arrived in the bucket, the amount-weighted days from the
// invoice to that registration, and how many landed by the invoice's month-end deadline.
export function retentionCohortQuery(dateRange: string, mode: BucketMode): string {
  const key = bucketKeyExpr(mode, 'ldt');
  return `
    SELECT
      ${key} AS Bucket,
      COUNT(*) AS ReceivedInvoices,
      SUM(r.RetentionReceived) AS ReceivedAmount,
      SUM(r.RetentionReceived * DATEDIFF(day, idt.FullDate, ldt.FullDate)) / NULLIF(SUM(r.RetentionReceived), 0) AS WeightedDays,
      SUM(CASE WHEN r.LastRetentionDateKey <= r.DeadlineDateKey THEN 1 ELSE 0 END) AS InMonthCount
    FROM fact.Fact_Invoice_Retention r
    JOIN dim.Dim_Date idt ON idt.DateKey = r.InvoiceDateKey
    JOIN dim.Dim_Date ldt ON ldt.DateKey = r.LastRetentionDateKey
    WHERE r.RetentionReceived > 0 AND r.LastRetentionDateKey IS NOT NULL
      ${buildDateWhereClause(dateRange, 'r', 'LastRetentionDateKey')}
    GROUP BY ${key}
    ORDER BY Bucket
  `;
}

// Every open FACT of the latest snapshot with its customer and casa matriz (or store, per dimension), for the
// per-customer CxC table. Both customer dimensions alias dim.Dim_Customer as `c`.
// Entidad does NOT use the shared dimension join (an INNER JOIN to Dim_LegalEntity): a customer whose
// LegalEntityKey is NULL (e.g. created between Load_Dim_Customer and Load_Dim_LegalEntity) would silently drop
// out of the table while still counting in the KPIs. It is left-joined and falls back to being its own group.
export function clientesQuery(dimension: Dimension): string {
  const entidad = dimension === 'cliente_entidad';
  const spec = getDimensionSpec(dimension);
  const join = entidad
    ? 'JOIN dim.Dim_Customer c ON c.CustomerKey = a.CustomerKey LEFT JOIN dim.Dim_LegalEntity le ON le.LegalEntityKey = c.LegalEntityKey'
    : spec.joinClause.replace(/\bf\b/g, 'a');
  const groupKey = entidad
    ? "ISNULL(CAST(le.LegalEntityKey AS varchar(20)), 'c' + CAST(c.CustomerKey AS varchar(20)))"
    : spec.valueExpr;
  const groupName = entidad ? 'ISNULL(le.LegalEntityName, ISNULL(c.CustomerName, c.CustomerCode))' : spec.labelExpr;
  return `
    SELECT ${groupKey} AS GroupKey, ${groupName} AS GroupName, c.LegalEntityRIF AS Rif,
      RTRIM(c.CustomerCode) AS CustomerCode, ISNULL(c.CustomerName, c.CustomerCode) AS CustomerName,
      RTRIM(a.InvoiceNumber) AS InvoiceNumber, CONVERT(char(10), a.InvoiceDate, 23) AS InvoiceDate,
      a.OutstandingBalance AS Saldo, a.Subtotal, a.VatAmount, a.RetentionReceived,
      CAST(c.IsRetentionAgent AS int) AS IsAgent, NULLIF(fx.RateSell, 0) AS Rate
    FROM fact.Fact_AR_Snapshot a
    ${INVOICE_RATE_JOIN}
    ${join}
    JOIN dim.Dim_DocumentType dt ON dt.DocumentTypeKey = a.DocumentTypeKey AND RTRIM(dt.DocumentTypeCode) = 'FACT'
    WHERE a.SnapshotDateKey = @snapshotDateKey AND a.IsCreditNote = 0
  `;
}
