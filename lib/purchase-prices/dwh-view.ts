import type { PriceRow, PriceTable } from './build';
import { lastPurchase, perPieceUsd, windowAverage } from './rules';
import { buildItemDetail, type ItemDetail } from './stats';
import type { PricedLine, Unidad } from './types';

export interface DwhItem {
  nombre: string;
  categoria: 'Insumo' | 'Empaque';
  unidad: Unidad;
  nota: string;
  precioFijoUsd: number | null;
  gramosPorPieza: number | null;
  unidadesPorPaquete: number | null;
  /** How many current-ERP article codes the mapping lists for this item. */
  articleCount: number;
}

export interface DwhPurchaseRow {
  nombre: string;
  /** YYYY-MM-DD */
  date: string;
  supplier: string | null;
  docNum: string;
  renglon: number;
  productCode: string;
  quantity: number;
  unitCode: string;
  priceUsd: number | null;
  discardReason: 'unidad' | 'moneda' | 'sin_tasa' | 'atipica' | null;
}

export interface DwhStockRow {
  nombre: string;
  productCode: string;
  warehouseCode: string;
  warehouseName: string;
  /** The article's own principal unit: the unit the ERP stores its stock in. */
  unitCode: string;
  stock: number;
}

export interface ItemStock {
  /** Sum over warehouses and codes; null when the item's codes are stocked in different units. */
  total: number | null;
  /** The common unit of the stock; null when mixed. */
  unit: string | null;
  /** Stock unit equals the unit the price is quoted in. */
  sameUnit: boolean;
  byWarehouse: { warehouse: string; stock: number; unit: string }[];
  /** total / quantity bought per day; only with a matching unit and an estimated consumption. */
  coverageDays: number | null;
}

export interface DwhPriceRow extends PriceRow {
  /** null = no mapped article or a fixed price: there is no inventory figure ("Sin datos"). */
  stock: ItemStock | null;
  detail: ItemDetail | null;
  /** Why a sin_compras item has no price; null for priced and fixed items. */
  motivo: string | null;
}
export interface DwhPriceResponse {
  rows: DwhPriceRow[];
  descartados: PriceTable['descartados'];
  loadedAtUtc: string | null;
}

function emptyRow(item: DwhItem): DwhPriceRow {
  return {
    nombre: item.nombre, categoria: item.categoria, unidad: item.unidad, estado: 'sin_compras', fuente: null, nota: item.nota,
    lastPriceUsd: null, lastDate: null, lastSupplier: null, lastDoc: null, lastArticle: null,
    avgPriceUsd: null, avgCount: 0, diffPct: null, lastPerPieceUsd: null, avgPerPieceUsd: null, detail: null,
    motivo: null, stock: null,
  };
}

/** Same figures as buildPriceTable for the current ERP, from lines the DWH already priced, plus frequency/stability detail. */
function buildStock(item: DwhItem, rows: DwhStockRow[]): ItemStock {
  const groups = new Map<string, { warehouse: string; stock: number; unit: string }>();
  for (const r of rows) {
    const k = `${r.warehouseCode}|${r.unitCode}`;
    const g = groups.get(k);
    if (g) g.stock += r.stock;
    else groups.set(k, { warehouse: r.warehouseName, stock: r.stock, unit: r.unitCode });
  }
  const byWarehouse = [...groups.values()];
  if (byWarehouse.length === 0) return { total: 0, unit: item.unidad, sameUnit: true, byWarehouse, coverageDays: null };
  const units = new Set(byWarehouse.map(g => g.unit));
  if (units.size > 1) return { total: null, unit: null, sameUnit: false, byWarehouse, coverageDays: null };
  const unit = byWarehouse[0].unit;
  return { total: byWarehouse.reduce((s, g) => s + g.stock, 0), unit, sameUnit: unit === item.unidad, byWarehouse, coverageDays: null };
}

export function buildDwhPriceResponse(input: { items: DwhItem[]; purchases: DwhPurchaseRow[]; stock?: DwhStockRow[]; loadedAtUtc: string | null }): DwhPriceResponse {
  const stockByItem = new Map<string, DwhStockRow[]>();
  for (const r of input.stock ?? []) stockByItem.set(r.nombre, [...(stockByItem.get(r.nombre) ?? []), r]);
  const byItem = new Map<string, DwhPurchaseRow[]>();
  for (const p of input.purchases) byItem.set(p.nombre, [...(byItem.get(p.nombre) ?? []), p]);

  const rows: DwhPriceRow[] = [];
  const descartados: PriceTable['descartados'] = [];

  for (const item of input.items) {
    const row = emptyRow(item);
    rows.push(row);

    if (item.precioFijoUsd != null) {
      Object.assign(row, { estado: 'fijo', fuente: 'fijo', lastPriceUsd: item.precioFijoUsd, lastPerPieceUsd: perPieceUsd(item.precioFijoUsd, item) });
      continue;
    }

    if (item.articleCount > 0) row.stock = buildStock(item, stockByItem.get(item.nombre) ?? []);
    const own = byItem.get(item.nombre) ?? [];
    const accepted: PricedLine[] = [];
    for (const p of own) {
      if (p.discardReason == null && p.priceUsd != null) {
        accepted.push({
          source: 'actual', docNum: p.docNum, renglon: p.renglon, coArt: p.productCode, artDes: '', coUni: p.unitCode, coMone: '',
          fecEmis: p.date, costUnitBsd: 0, costUnitOm: null, quantity: p.quantity, supplier: p.supplier, priceUsd: p.priceUsd,
        });
      } else if (p.discardReason) {
        descartados.push({
          nombre: item.nombre, source: 'actual', docNum: p.docNum, coArt: p.productCode, fecEmis: p.date,
          coUni: p.unitCode, quantity: p.quantity, reason: p.discardReason,
        });
      }
    }

    const last = lastPurchase(accepted);
    if (!last) {
      row.motivo = item.articleCount === 0 ? 'Sin artículo mapeado' : own.some(p => p.discardReason) ? 'Todas las líneas descartadas' : 'Sin compras registradas';
      continue;
    }
    const avg = windowAverage(accepted, last);
    Object.assign(row, {
      estado: 'ok', fuente: 'actual',
      lastPriceUsd: last.priceUsd, lastDate: last.fecEmis, lastSupplier: last.supplier, lastDoc: last.docNum, lastArticle: last.coArt,
      avgPriceUsd: avg.avgUsd, avgCount: avg.count, diffPct: avg.avgUsd > 0 ? last.priceUsd / avg.avgUsd - 1 : null,
      lastPerPieceUsd: perPieceUsd(last.priceUsd, item), avgPerPieceUsd: perPieceUsd(avg.avgUsd, item),
      detail: buildItemDetail(accepted.map(a => ({ date: a.fecEmis, supplier: a.supplier, docNum: a.docNum, renglon: a.renglon, quantity: a.quantity, priceUsd: a.priceUsd }))),
    });
    const perDay = row.detail?.frequency.qtyPerDay;
    if (row.stock && row.stock.sameUnit && row.stock.total != null && perDay != null && perDay > 0) {
      row.stock.coverageDays = row.stock.total / perDay;
    }
  }
  return { rows, descartados, loadedAtUtc: input.loadedAtUtc };
}
