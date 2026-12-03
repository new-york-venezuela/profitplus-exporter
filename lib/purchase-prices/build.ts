import { chooseSource, filterLines, lastPurchase, perPieceUsd, windowAverage } from './rules';
import type { DiscardReason, MappingRow, PricedLine, PurchaseLine, RateFor, Source } from './types';

export interface PriceRow {
  nombre: string;
  categoria: string;
  unidad: string;
  estado: 'ok' | 'fijo' | 'sin_compras';
  fuente: Source | 'fijo' | null;
  nota: string;
  lastPriceUsd: number | null;
  lastDate: string | null;
  lastSupplier: string | null;
  lastDoc: string | null;
  lastArticle: string | null;
  avgPriceUsd: number | null;
  avgCount: number;
  diffPct: number | null;
  lastPerPieceUsd: number | null;
  avgPerPieceUsd: number | null;
}

export interface PriceTable {
  rows: PriceRow[];
  sinCompras: { nombre: string; motivo: string }[];
  descartados: {
    nombre: string;
    source: Source;
    docNum: string;
    coArt: string;
    fecEmis: string;
    coUni: string;
    quantity: number;
    reason: DiscardReason;
  }[];
  candidatos: { source: Source; coArt: string; artDes: string; lastDate: string; lines: number }[];
}

const key = (code: string) => code.trim().toLowerCase();

function emptyRow(m: MappingRow): PriceRow {
  return {
    nombre: m.nombre, categoria: m.categoria, unidad: m.unidad, estado: 'sin_compras', fuente: null, nota: m.nota,
    lastPriceUsd: null, lastDate: null, lastSupplier: null, lastDoc: null, lastArticle: null,
    avgPriceUsd: null, avgCount: 0, diffPct: null, lastPerPieceUsd: null, avgPerPieceUsd: null,
  };
}

export function buildPriceTable(input: {
  mapping: MappingRow[];
  lines: PurchaseLine[];
  rateFor: RateFor;
  includeLegacy: boolean;
}): PriceTable {
  const { mapping, rateFor, includeLegacy } = input;
  const lines = includeLegacy ? input.lines : input.lines.filter(l => l.source === 'actual');
  const table: PriceTable = { rows: [], sinCompras: [], descartados: [], candidatos: [] };
  const mapped = { actual: new Set<string>(), legacy: new Set<string>() };

  for (const m of mapping) {
    m.coArtActual.forEach(c => mapped.actual.add(key(c)));
    m.coArtLegacy.forEach(c => mapped.legacy.add(key(c)));
    const row = emptyRow(m);

    if (m.precioFijoUsd != null) {
      Object.assign(row, { estado: 'fijo', fuente: 'fijo', lastPriceUsd: m.precioFijoUsd });
      row.lastPerPieceUsd = perPieceUsd(m.precioFijoUsd, m);
      table.rows.push(row);
      continue;
    }

    const own = (source: Source, codes: string[]) => {
      const set = new Set(codes.map(key));
      return lines.filter(l => l.source === source && set.has(key(l.coArt)));
    };
    const actual = filterLines(own('actual', m.coArtActual), m.unidad, rateFor);
    const legacy = filterLines(own('legacy', m.coArtLegacy), m.unidad, rateFor);
    const source = chooseSource([...actual.accepted, ...legacy.accepted]);
    const accepted: PricedLine[] = source === 'actual' ? actual.accepted : source === 'legacy' ? legacy.accepted : [];
    const discarded = source === 'actual' ? actual.discarded : [...actual.discarded, ...legacy.discarded];

    for (const d of discarded) {
      table.descartados.push({
        nombre: m.nombre, source: d.line.source, docNum: d.line.docNum, coArt: d.line.coArt.trim(),
        fecEmis: d.line.fecEmis, coUni: d.line.coUni, quantity: d.line.quantity, reason: d.reason,
      });
    }

    const last = lastPurchase(accepted);
    if (!last || !source) {
      const hasCodes = m.coArtActual.length + (includeLegacy ? m.coArtLegacy.length : 0) > 0;
      table.sinCompras.push({ nombre: m.nombre, motivo: !hasCodes ? 'Sin artículo mapeado' : discarded.length ? 'Todas las líneas descartadas' : 'Sin compras registradas' });
      table.rows.push(row);
      continue;
    }

    const avg = windowAverage(accepted, last);
    Object.assign(row, {
      estado: 'ok', fuente: source,
      lastPriceUsd: last.priceUsd, lastDate: last.fecEmis, lastSupplier: last.supplier, lastDoc: last.docNum, lastArticle: last.coArt.trim(),
      avgPriceUsd: avg.avgUsd, avgCount: avg.count, diffPct: avg.avgUsd > 0 ? last.priceUsd / avg.avgUsd - 1 : null,
      lastPerPieceUsd: perPieceUsd(last.priceUsd, m), avgPerPieceUsd: perPieceUsd(avg.avgUsd, m),
    });
    table.rows.push(row);
  }

  const cand = new Map<string, PriceTable['candidatos'][number]>();
  for (const l of lines) {
    if (mapped[l.source].has(key(l.coArt))) continue;
    const k = `${l.source}|${key(l.coArt)}`;
    const e = cand.get(k);
    if (!e) cand.set(k, { source: l.source, coArt: l.coArt.trim(), artDes: l.artDes, lastDate: l.fecEmis, lines: 1 });
    else {
      e.lines += 1;
      if (l.fecEmis > e.lastDate) e.lastDate = l.fecEmis;
    }
  }
  table.candidatos = [...cand.values()].sort((a, b) => a.artDes.localeCompare(b.artDes));
  return table;
}
