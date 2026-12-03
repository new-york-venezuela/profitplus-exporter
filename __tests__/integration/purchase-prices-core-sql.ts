// Test support: runs the CORE block of migrations/dwh/0049_purchase_prices.sql (the body of
// dwh.Load_Fact_PurchasePrice) against TEMP-TABLE copies of every table it reads, inside a rolled-back transaction.
// Needs no CREATE permission, writes nothing outside tempdb, and tests the migration's real SQL text.
import { readFileSync } from 'node:fs';
import sql from 'mssql';

const MIGRATION = 'migrations/dwh/0049_purchase_prices.sql';

export interface CoreItem { unidad: string; precioFijoUsd?: number | null; codes: string[] }
export interface CoreLine {
  doc: string; reng: number; coArt: string; coUni: string; coMone: string;
  /** YYYY-MM-DD */ date: string;
  costUnit: number; costUnitOm?: number | null; quantity: number; coProv?: string; anulado?: boolean;
}
export interface CoreRow {
  itemKey: number; dateKey: number; supplierKey: number | null; invoice: string; line: number; productCode: string;
  quantity: number; unitCode: string; priceUsd: number | null; reason: string | null;
}

export function coreSql(): string {
  const text = readFileSync(MIGRATION, 'utf8');
  const m = text.match(/-- BEGIN CORE\n([\s\S]*?)-- END CORE/);
  if (!m) throw new Error('CORE markers not found in 0049');
  return m[1]
    .replace(/\bfact\.Fact_PurchasePrice\b/g, '#Fact_PurchasePrice')
    .replace(/\bdim\.Dim_PurchaseItemArticle\b/g, '#Dim_PurchaseItemArticle')
    .replace(/\bdim\.Dim_PurchaseItem\b/g, '#Dim_PurchaseItem')
    .replace(/\bdim\.Dim_Supplier\b/g, '#Dim_Supplier')
    .replace(/\bfact\.Fact_ExchangeRate\b/g, '#Fact_ExchangeRate')
    .replace(/\bNcake_a\.dbo\.saFacturaCompraReng\b/g, '#saFacturaCompraReng')
    .replace(/\bNcake_a\.dbo\.saFacturaCompra\b/g, '#saFacturaCompra');
}

const DDL = `
CREATE TABLE #Dim_PurchaseItem (ItemKey int, Unidad varchar(6) COLLATE DATABASE_DEFAULT, PrecioFijoUsd decimal(18,5) NULL);
CREATE TABLE #Dim_PurchaseItemArticle (ItemKey int, ProductCode char(30) COLLATE DATABASE_DEFAULT);
CREATE TABLE #Dim_Supplier (SupplierKey int, SupplierCode char(16) COLLATE DATABASE_DEFAULT);
CREATE TABLE #Dim_Currency (CurrencyKey int, CurrencyCode char(6) COLLATE DATABASE_DEFAULT);
CREATE TABLE #Fact_ExchangeRate (DateKey int, CurrencyKey int, RateSell decimal(21,8) NULL);
CREATE TABLE #saFacturaCompra (doc_num char(20) COLLATE SQL_Latin1_General_CP1_CI_AS, co_prov char(16) COLLATE SQL_Latin1_General_CP1_CI_AS,
  co_mone char(6) COLLATE SQL_Latin1_General_CP1_CI_AS, fec_emis smalldatetime, anulado bit NULL);
CREATE TABLE #saFacturaCompraReng (doc_num char(20) COLLATE SQL_Latin1_General_CP1_CI_AS, reng_num int, co_art char(30) COLLATE SQL_Latin1_General_CP1_CI_AS,
  co_uni char(6) COLLATE SQL_Latin1_General_CP1_CI_AS, cost_unit decimal(18,5), cost_unit_om decimal(18,5) NULL, total_art decimal(18,5));
CREATE TABLE #Fact_PurchasePrice (ItemKey int, DateKey int, SupplierKey int NULL, InvoiceNumber char(20), LineNumber int, ProductCode char(30),
  Quantity decimal(18,5), UnitCode varchar(6), PriceUsd decimal(18,6) NULL, DiscardReason varchar(10) NULL);
`;

const RESULT = `
SELECT ItemKey AS itemKey, DateKey AS dateKey, SupplierKey AS supplierKey, RTRIM(InvoiceNumber) AS invoice, LineNumber AS line,
       RTRIM(ProductCode) AS productCode, Quantity AS quantity, UnitCode AS unitCode, PriceUsd AS priceUsd, DiscardReason AS reason
FROM #Fact_PurchasePrice ORDER BY ItemKey, DateKey, InvoiceNumber, LineNumber`;

async function run(pool: sql.ConnectionPool, seed: (tx: sql.Transaction) => Promise<void>, itemSeed: string): Promise<CoreRow[]> {
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await new sql.Request(tx).batch(DDL);
    await seed(tx);
    await new sql.Request(tx).batch(itemSeed);
    await new sql.Request(tx).batch(`DECLARE @UsdKey int = (SELECT TOP 1 CurrencyKey FROM #Dim_Currency WHERE RTRIM(CurrencyCode) = 'USD');\n${coreSql()}`);
    const rows = (await new sql.Request(tx).query(RESULT)).recordset;
    return rows.map(r => ({ ...r, quantity: Number(r.quantity), priceUsd: r.priceUsd == null ? null : Number(r.priceUsd), reason: r.reason ?? null }));
  } finally {
    await tx.rollback();
  }
}

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const num = (n: number | null | undefined) => (n == null ? 'NULL' : String(n));

function itemsSql(items: CoreItem[]): string {
  return items.map((it, i) => {
    const key = i + 1;
    return `INSERT INTO #Dim_PurchaseItem VALUES (${key}, ${q(it.unidad)}, ${num(it.precioFijoUsd)});\n` +
      it.codes.map(c => `INSERT INTO #Dim_PurchaseItemArticle VALUES (${key}, ${q(c)});`).join('\n');
  }).join('\n');
}

/** Synthetic scenario: full control of invoices, rates and suppliers. */
export function priceSynthetic(
  pool: sql.ConnectionPool,
  input: { items: CoreItem[]; lines: CoreLine[]; rates: { date: string; rate: number }[]; suppliers?: { code: string; key: number }[] },
): Promise<CoreRow[]> {
  const dk = (d: string) => Number(d.replaceAll('-', ''));
  const seed = async (tx: sql.Transaction) => {
    const parts = [
      `INSERT INTO #Dim_Currency VALUES (1, 'USD'), (2, 'BSD');`,
      ...input.rates.map(r => `INSERT INTO #Fact_ExchangeRate VALUES (${dk(r.date)}, 1, ${r.rate});`),
      ...(input.suppliers ?? []).map(s => `INSERT INTO #Dim_Supplier VALUES (${s.key}, ${q(s.code)});`),
      ...input.lines.map(l =>
        `INSERT INTO #saFacturaCompra VALUES (${q(l.doc)}, ${q(l.coProv ?? 'P0')}, ${q(l.coMone)}, '${l.date}', ${l.anulado ? 1 : 0});\n` +
        `INSERT INTO #saFacturaCompraReng VALUES (${q(l.doc)}, ${l.reng}, ${q(l.coArt)}, ${q(l.coUni)}, ${l.costUnit}, ${num(l.costUnitOm)}, ${l.quantity});`),
    ];
    await new sql.Request(tx).batch(parts.join('\n'));
  };
  return run(pool, seed, itemsSql(input.items));
}

/** Real data (read-only copies of the live ERP purchase tables and the DWH rate/supplier tables) for the given items. */
export function priceReal(pool: sql.ConnectionPool, items: CoreItem[]): Promise<CoreRow[]> {
  const dwh = process.env.DW_NAME ?? 'DWH_AlimentosNY';
  const seed = async (tx: sql.Transaction) => {
    await new sql.Request(tx).batch(`
      INSERT INTO #Dim_Currency SELECT CurrencyKey, CurrencyCode FROM [${dwh}].dim.Dim_Currency;
      INSERT INTO #Fact_ExchangeRate SELECT DateKey, CurrencyKey, RateSell FROM [${dwh}].fact.Fact_ExchangeRate;
      INSERT INTO #Dim_Supplier SELECT SupplierKey, SupplierCode FROM [${dwh}].dim.Dim_Supplier;
      INSERT INTO #saFacturaCompra SELECT doc_num, co_prov, co_mone, fec_emis, anulado FROM dbo.saFacturaCompra;
      INSERT INTO #saFacturaCompraReng SELECT doc_num, reng_num, co_art, co_uni, cost_unit, cost_unit_om, total_art FROM dbo.saFacturaCompraReng;`);
  };
  return run(pool, seed, itemsSql(items));
}
