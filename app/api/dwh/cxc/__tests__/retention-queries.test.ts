import { describe, test, expect } from 'bun:test';
import { clientesQuery, retentionCohortQuery, OPEN_FACT_ROWS_QUERY } from '../retention-queries';
import { bucketKeyExpr } from '@/app/api/dwh/lib/query-builder';

describe('clientesQuery', () => {
  test('entidad: left-joins Dim_LegalEntity so a customer without a legal entity is still listed, as its own group', () => {
    const q = clientesQuery('cliente_entidad');
    expect(q).toContain('LEFT JOIN dim.Dim_LegalEntity le ON le.LegalEntityKey = c.LegalEntityKey');
    expect(q).not.toMatch(/(?<!LEFT )JOIN dim\.Dim_LegalEntity/);
    expect(q).toContain("ISNULL(CAST(le.LegalEntityKey AS varchar(20)), 'c' + CAST(c.CustomerKey AS varchar(20))) AS GroupKey");
    expect(q).toContain('ISNULL(le.LegalEntityName, ISNULL(c.CustomerName, c.CustomerCode)) AS GroupName');
  });

  test('tienda: unchanged, one group per store', () => {
    const q = clientesQuery('cliente_tienda');
    expect(q).not.toContain('Dim_LegalEntity');
    expect(q).toContain('CAST(c.CustomerKey AS varchar(20)) AS GroupKey');
  });
});

describe('USD rate of the invoice date', () => {
  const join = /LEFT JOIN fact\.Fact_ExchangeRate fx ON fx\.DateKey = CONVERT\(int, FORMAT\(a\.InvoiceDate, 'yyyyMMdd'\)\)/;
  test('the open-FACT rows carry the rate of their own invoice date, not the snapshot date', () => {
    expect(OPEN_FACT_ROWS_QUERY).toMatch(join);
    expect(OPEN_FACT_ROWS_QUERY).toContain('NULLIF(fx.RateSell, 0) AS Rate');
    expect(OPEN_FACT_ROWS_QUERY).not.toContain('SnapshotDateKey = fx');
  });
  test('the customer rows carry it too, for both dimensions', () => {
    for (const d of ['cliente_entidad', 'cliente_tienda'] as const) {
      expect(clientesQuery(d)).toMatch(join);
      expect(clientesQuery(d)).toContain('NULLIF(fx.RateSell, 0) AS Rate');
    }
  });
});

describe('retentionCohortQuery', () => {
  test('groups by the page bucket of the day the retención was registered and filters on that date', () => {
    for (const mode of ['day', 'week', 'month'] as const) {
      const q = retentionCohortQuery('custom:2026-01-01:2026-12-31', mode);
      expect(q).toContain(`${bucketKeyExpr(mode, 'ldt')} AS Bucket`);
      expect(q).toContain('r.LastRetentionDateKey');
      expect(q).not.toContain("InvoiceDateKey >=");
    }
  });

  test('the overview rows cover every non-credit-note document and flag which ones are FACT', () => {
    expect(OPEN_FACT_ROWS_QUERY).toContain("LEFT JOIN dim.Dim_DocumentType dt");
    expect(OPEN_FACT_ROWS_QUERY).not.toContain("AND RTRIM(dt.DocumentTypeCode) = 'FACT'\n  WHERE");
    expect(OPEN_FACT_ROWS_QUERY).toContain("AS IsFact");
    expect(OPEN_FACT_ROWS_QUERY).toContain('a.IsCreditNote = 0');
  });
});
