import type sql from 'mssql';
import type { DwhItem, DwhPurchaseRow, DwhStockRow } from './dwh-view';

const str = (v: unknown) => String(v ?? '').trim();
const numOrNull = (v: unknown) => (v == null ? null : Number(v));

function dateFromKey(key: unknown): string {
  const s = String(key);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

/** Reads the mapping copy and every priced purchase line from the DWH. Never touches the ERP. */
export async function fetchDwhPriceInputs(pool: sql.ConnectionPool): Promise<{
  items: DwhItem[];
  purchases: DwhPurchaseRow[];
  stock: DwhStockRow[];
  loadedAtUtc: string | null;
}> {
  const items = await pool.request().query(`
    SELECT it.Nombre, it.Categoria, it.Unidad, it.Nota, it.PrecioFijoUsd, it.GramosPorPieza, it.UnidadesPorPaquete,
           (SELECT COUNT(*) FROM dim.Dim_PurchaseItemArticle a WHERE a.ItemKey = it.ItemKey) AS ArticleCount
    FROM dim.Dim_PurchaseItem it ORDER BY it.SortOrder`);
  const purchases = await pool.request().query(`
    SELECT it.Nombre, f.DateKey, RTRIM(s.SupplierName) AS Supplier, RTRIM(f.InvoiceNumber) AS InvoiceNumber, f.LineNumber,
           RTRIM(f.ProductCode) AS ProductCode, f.Quantity, RTRIM(f.UnitCode) AS UnitCode, f.PriceUsd, f.DiscardReason, f.LoadedAtUtc
    FROM fact.Fact_PurchasePrice f
    INNER JOIN dim.Dim_PurchaseItem it ON it.ItemKey = f.ItemKey
    LEFT JOIN dim.Dim_Supplier s ON s.SupplierKey = f.SupplierKey
    ORDER BY it.SortOrder, f.DateKey, f.InvoiceNumber, f.LineNumber`);
  const stock = await pool.request().query(`
    SELECT it.Nombre, RTRIM(k.ProductCode) AS ProductCode, RTRIM(k.WarehouseCode) AS WarehouseCode, RTRIM(k.WarehouseName) AS WarehouseName,
           RTRIM(k.UnitCode) AS UnitCode, k.Stock
    FROM fact.Fact_PurchaseItemStock k
    INNER JOIN dim.Dim_PurchaseItem it ON it.ItemKey = k.ItemKey
    ORDER BY it.SortOrder, k.WarehouseCode, k.ProductCode`);

  let loaded: Date | null = null;
  const rows: DwhPurchaseRow[] = purchases.recordset.map(r => {
    const at = r.LoadedAtUtc as Date | null;
    if (at && (!loaded || at > loaded)) loaded = at;
    return {
      nombre: str(r.Nombre), date: dateFromKey(r.DateKey), supplier: r.Supplier == null ? null : str(r.Supplier),
      docNum: str(r.InvoiceNumber), renglon: Number(r.LineNumber), productCode: str(r.ProductCode),
      quantity: Number(r.Quantity), unitCode: str(r.UnitCode), priceUsd: numOrNull(r.PriceUsd),
      discardReason: r.DiscardReason == null ? null : str(r.DiscardReason) as DwhPurchaseRow['discardReason'],
    };
  });

  return {
    items: items.recordset.map(r => ({
      nombre: str(r.Nombre), categoria: str(r.Categoria) as DwhItem['categoria'], unidad: str(r.Unidad) as DwhItem['unidad'],
      nota: str(r.Nota), precioFijoUsd: numOrNull(r.PrecioFijoUsd), gramosPorPieza: numOrNull(r.GramosPorPieza),
      unidadesPorPaquete: numOrNull(r.UnidadesPorPaquete), articleCount: Number(r.ArticleCount ?? 0),
    })),
    purchases: rows,
    stock: stock.recordset.map(r => ({
      nombre: str(r.Nombre), productCode: str(r.ProductCode), warehouseCode: str(r.WarehouseCode), warehouseName: str(r.WarehouseName),
      unitCode: str(r.UnitCode), stock: Number(r.Stock),
    })),
    loadedAtUtc: loaded ? (loaded as Date).toISOString() : null,
  };
}
