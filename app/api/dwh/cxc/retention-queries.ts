import { buildDateWhereClause, usdConversionJoin } from '@/app/api/dwh/lib/query-builder';

// Open FACT documents of the latest snapshot with their subtotal / IVA / retención columns.
// Credit notes and other document types are not part of the retención view.
export const OPEN_FACT_ROWS_QUERY = `
  SELECT a.OutstandingBalance AS Saldo, a.Subtotal, a.VatAmount, a.RetentionReceived,
    CAST(c.IsRetentionAgent AS int) AS IsAgent,
    CONVERT(char(10), a.InvoiceDate, 23) AS InvoiceDate
  FROM fact.Fact_AR_Snapshot a
  JOIN dim.Dim_Customer c ON c.CustomerKey = a.CustomerKey
  JOIN dim.Dim_DocumentType dt ON dt.DocumentTypeKey = a.DocumentTypeKey AND RTRIM(dt.DocumentTypeCode) = 'FACT'
  WHERE a.SnapshotDateKey = @snapshotDateKey AND a.IsCreditNote = 0
`;

// USD rate of the snapshot date (AR balances are priced as of the snapshot, see cxc/route.ts).
export const SNAPSHOT_RATE_QUERY = `
  SELECT TOP 1 fx.RateSell AS Rate
  FROM fact.Fact_AR_Snapshot a
  ${usdConversionJoin('a', 'SnapshotDateKey')}
  WHERE a.SnapshotDateKey = @snapshotDateKey
`;

// Retención timeliness by invoice month: invoices whose retención has been registered, the amount-weighted
// days from the invoice to its last retención, and how many landed by the month-end deadline.
export function retentionCohortQuery(dateRange: string): string {
  return `
    SELECT
      LEFT(CAST(r.InvoiceDateKey AS varchar(8)), 4) + '-' + SUBSTRING(CAST(r.InvoiceDateKey AS varchar(8)), 5, 2) AS Month,
      COUNT(*) AS ReceivedInvoices,
      SUM(r.RetentionReceived) AS ReceivedAmount,
      SUM(r.RetentionReceived * DATEDIFF(day, idt.FullDate, ldt.FullDate)) / NULLIF(SUM(r.RetentionReceived), 0) AS WeightedDays,
      SUM(CASE WHEN r.LastRetentionDateKey <= r.DeadlineDateKey THEN 1 ELSE 0 END) AS InMonthCount
    FROM fact.Fact_Invoice_Retention r
    JOIN dim.Dim_Date idt ON idt.DateKey = r.InvoiceDateKey
    JOIN dim.Dim_Date ldt ON ldt.DateKey = r.LastRetentionDateKey
    WHERE r.RetentionReceived > 0 AND r.LastRetentionDateKey IS NOT NULL
      ${buildDateWhereClause(dateRange, 'r', 'InvoiceDateKey')}
    GROUP BY LEFT(CAST(r.InvoiceDateKey AS varchar(8)), 4) + '-' + SUBSTRING(CAST(r.InvoiceDateKey AS varchar(8)), 5, 2)
    ORDER BY Month
  `;
}
