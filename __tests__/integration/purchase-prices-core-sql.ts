// Test support: runs the CORE block of migrations/dwh/0050_purchase_item_stock.sql (the body of
// dwh.Load_Fact_PurchasePrice) against TEMP-TABLE copies of every table it reads, inside a rolled-back transaction.
// Needs no CREATE permission, writes nothing outside tempdb, and tests the migration's real SQL text.
import { readFileSync } from 'node:fs';
import sql from 'mssql';

const MIGRATION = 'migrations/dwh/0050_purchase_item_stock.sql'; // latest version of the proc (CORE + STOCK blocks)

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

export function coreSql(block: 'CORE' | 'STOCK' = 'CORE'): string {
  const text = readFileSync(MIGRATION, 'utf8');
  const m = text.match(new RegExp(`-- BEGIN ${block}\\n([\\s\\S]*?)-- END ${block}`));
  if (!m) throw new Error(`${block} markers not found in 0050`);
  return m[1]
    .replace(/\bfact\.Fact_PurchaseItemStock\b/g, '#Fact_PurchaseItemStock')
    .replace(/\bNcake_a\.dbo\.saStockAlmacen\b/g, '#saStockAlmacen')
    .replace(/\bNcake_a\.dbo\.saAlmacen\b/g, '#saAlmacen')
    .replace(/\bNcake_a\.dbo\.saArtUnidad\b/g, '#saArtUnidad')
    .replace(/\bfact\.Fact_PurchasePrice\b/g, '#Fact_PurchasePrice')
    .replace(/\bdim\.Dim_PurchaseItemArticle\b/g, '#Dim_PurchaseItemArticle')
    .replace(/\bdim\.Dim_PurchaseItem\b/g, '#Dim_PurchaseItem')
    .replace(/\bdim\.Dim_Supplier\b/g, '#Dim_Supplier')
    .replace(/\bNcake_a\.dbo\.saTasa\b/g, '#saTasa')
    .replace(/\bNcake_a\.dbo\.saFacturaCompraReng\b/g, '#saFacturaCompraReng')
    .replace(/\bNcake_a\.dbo\.saFacturaCompra\b/g, '#saFacturaCompra');
}

const DDL = `
CREATE TABLE #Dim_PurchaseItem (ItemKey int, Unidad varchar(6) COLLATE DATABASE_DEFAULT, PrecioFijoUsd decimal(18,5) NULL);
CREATE TABLE #Dim_PurchaseItemArticle (ItemKey int, ProductCode char(30) COLLATE DATABASE_DEFAULT);
CREATE TABLE #Dim_Supplier (SupplierKey int, SupplierCode char(16) COLLATE DATABASE_DEFAULT);
CREATE TABLE #saTasa (fecha smalldatetime, co_mone char(6) COLLATE SQL_Latin1_General_CP1_CI_AS, tasa_v decimal(21,8));
CREATE TABLE #saFacturaCompra (doc_num char(20) COLLATE SQL_Latin1_General_CP1_CI_AS, co_prov char(16) COLLATE SQL_Latin1_General_CP1_CI_AS,
  co_mone char(6) COLLATE SQL_Latin1_General_CP1_CI_AS, fec_emis smalldatetime, anulado bit NULL);
CREATE TABLE #saFacturaCompraReng (doc_num char(20) COLLATE SQL_Latin1_General_CP1_CI_AS, reng_num int, co_art char(30) COLLATE SQL_Latin1_General_CP1_CI_AS,
  co_uni char(6) COLLATE SQL_Latin1_General_CP1_CI_AS, cost_unit decimal(18,5), cost_unit_om decimal(18,5) NULL, total_art decimal(18,5));
CREATE TABLE #saStockAlmacen (co_alma char(6) COLLATE SQL_Latin1_General_CP1_CI_AS, co_art char(30) COLLATE SQL_Latin1_General_CP1_CI_AS,
  tipo char(4) COLLATE SQL_Latin1_General_CP1_CI_AS, stock decimal(18,5));
CREATE TABLE #saAlmacen (co_alma char(6) COLLATE SQL_Latin1_General_CP1_CI_AS, des_alma varchar(60) COLLATE SQL_Latin1_General_CP1_CI_AS);
CREATE TABLE #saArtUnidad (co_art char(30) COLLATE SQL_Latin1_General_CP1_CI_AS, co_uni char(6) COLLATE SQL_Latin1_General_CP1_CI_AS, uni_principal bit);
CREATE TABLE #Fact_PurchaseItemStock (ItemKey int, ProductCode char(30), WarehouseCode varchar(6), WarehouseName varchar(60), UnitCode varchar(6), Stock decimal(18,5));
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
    await new sql.Request(tx).batch(`${coreSql()}`);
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
  const seed = async (tx: sql.Transaction) => {
    const parts = [
      ...input.rates.map(r => `INSERT INTO #saTasa VALUES ('${r.date}', 'USD', ${r.rate});`),
      ...(input.suppliers ?? []).map(s => `INSERT INTO #Dim_Supplier VALUES (${s.key}, ${q(s.code)});`),
      ...input.lines.map(l =>
        `INSERT INTO #saFacturaCompra VALUES (${q(l.doc)}, ${q(l.coProv ?? 'P0')}, ${q(l.coMone)}, '${l.date}', ${l.anulado ? 1 : 0});\n` +
        `INSERT INTO #saFacturaCompraReng VALUES (${q(l.doc)}, ${l.reng}, ${q(l.coArt)}, ${q(l.coUni)}, ${l.costUnit}, ${num(l.costUnitOm)}, ${l.quantity});`),
    ];
    await new sql.Request(tx).batch(parts.join('\n'));
  };
  return run(pool, seed, itemsSql(input.items));
}

/** Real data (read-only copies of the live ERP purchase and rate tables and the DWH supplier table) for the given items. */
export function priceReal(pool: sql.ConnectionPool, items: CoreItem[]): Promise<CoreRow[]> {
  const dwh = process.env.DW_NAME ?? 'DWH_AlimentosNY';
  const seed = async (tx: sql.Transaction) => {
    await new sql.Request(tx).batch(`
      INSERT INTO #saTasa SELECT fecha, co_mone, tasa_v FROM dbo.saTasa;
      INSERT INTO #Dim_Supplier SELECT SupplierKey, SupplierCode FROM [${dwh}].dim.Dim_Supplier;
      INSERT INTO #saFacturaCompra SELECT doc_num, co_prov, co_mone, fec_emis, anulado FROM dbo.saFacturaCompra;
      INSERT INTO #saFacturaCompraReng SELECT doc_num, reng_num, co_art, co_uni, cost_unit, cost_unit_om, total_art FROM dbo.saFacturaCompraReng;`);
  };
  return run(pool, seed, itemsSql(items));
}

export interface StockRow { itemKey: number; productCode: string; warehouseCode: string; warehouseName: string; unitCode: string; stock: number }

/** Synthetic scenario for the stock block. */
export async function stockSynthetic(
  pool: sql.ConnectionPool,
  input: {
    items: CoreItem[];
    stock: { coArt: string; coAlma: string; stock: number; tipo?: string }[];
    warehouses: { code: string; name: string }[];
    primaryUnits: { coArt: string; unit: string }[];
  },
): Promise<StockRow[]> {
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await new sql.Request(tx).batch(DDL);
    await new sql.Request(tx).batch([
      itemsSql(input.items),
      ...input.warehouses.map(w => `INSERT INTO #saAlmacen VALUES (${q(w.code)}, ${q(w.name)});`),
      ...input.primaryUnits.map(u => `INSERT INTO #saArtUnidad VALUES (${q(u.coArt)}, ${q(u.unit)}, 1);`),
      ...input.stock.map(s => `INSERT INTO #saStockAlmacen VALUES (${q(s.coAlma)}, ${q(s.coArt)}, ${q(s.tipo ?? 'ACT')}, ${s.stock});`),
    ].join('\n'));
    await new sql.Request(tx).batch(coreSql('STOCK'));
    const rows = (await new sql.Request(tx).query(
      `SELECT ItemKey AS itemKey, RTRIM(ProductCode) AS productCode, WarehouseCode AS warehouseCode, WarehouseName AS warehouseName,
              UnitCode AS unitCode, Stock AS stock FROM #Fact_PurchaseItemStock ORDER BY ItemKey, ProductCode, WarehouseCode`)).recordset;
    return rows.map(r => ({ ...r, stock: Number(r.stock) }));
  } finally {
    await tx.rollback();
  }
}
