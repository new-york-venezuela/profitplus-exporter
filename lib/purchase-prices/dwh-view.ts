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

export interface DwhPriceRow extends PriceRow {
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
    motivo: null,
  };
}

/** Same figures as buildPriceTable for the current ERP, from lines the DWH already priced, plus frequency/stability detail. */
export function buildDwhPriceResponse(input: { items: DwhItem[]; purchases: DwhPurchaseRow[]; loadedAtUtc: string | null }): DwhPriceResponse {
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
  }
  return { rows, descartados, loadedAtUtc: input.loadedAtUtc };
}
