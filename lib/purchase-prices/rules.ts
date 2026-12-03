import { addDaysKey } from '@/lib/dates';
import type { DiscardReason, MappingRow, PricedLine, PurchaseLine, RateFor, Source } from './types';

const USD_CODES = new Set(['USD', 'US$']);
const REDENOMINATION_KEY = '2021-10-01';
const WINDOW_DAYS = 60;
const OUTLIER_FACTOR = 5;
/** Stray charge lines under a real article are worth cents (e.g. 0.01 Bs x 1); real purchases are not. */
const MIN_LINE_TOTAL_USD = 0.25;

export function priceLineUsd(
  line: PurchaseLine,
  rateFor: RateFor,
): { priceUsd: number } | { reason: 'moneda' | 'fecha' | 'sin_tasa' } {
  if (line.coMone === 'BS') return { reason: 'moneda' };
  if (line.source === 'legacy' && line.fecEmis < REDENOMINATION_KEY) return { reason: 'fecha' };
  if (USD_CODES.has(line.coMone)) {
    if (line.costUnitOm == null || !(line.costUnitOm > 0)) return { reason: 'sin_tasa' };
    return { priceUsd: line.costUnitOm };
  }
  const rate = rateFor(line.source, line.fecEmis);
  if (rate == null || !(rate > 0)) return { reason: 'sin_tasa' };
  return { priceUsd: line.costUnitBsd / rate };
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function filterLines(
  lines: PurchaseLine[],
  unidad: MappingRow['unidad'],
  rateFor: RateFor,
): { accepted: PricedLine[]; discarded: { line: PurchaseLine; reason: DiscardReason }[] } {
  const discarded: { line: PurchaseLine; reason: DiscardReason }[] = [];
  const candidates: PricedLine[] = [];
  for (const line of lines) {
    if (line.coUni !== unidad) {
      discarded.push({ line, reason: 'unidad' });
      continue;
    }
    const priced = priceLineUsd(line, rateFor);
    if ('reason' in priced) {
      discarded.push({ line, reason: priced.reason });
      continue;
    }
    if (priced.priceUsd * line.quantity < MIN_LINE_TOTAL_USD) {
      discarded.push({ line, reason: 'atipica' });
      continue;
    }
    candidates.push({ ...line, priceUsd: priced.priceUsd });
  }
  if (candidates.length < 3) return { accepted: candidates, discarded };
  const med = median(candidates.map(c => c.priceUsd));
  const accepted: PricedLine[] = [];
  for (const c of candidates) {
    if (c.priceUsd > med * OUTLIER_FACTOR || c.priceUsd < med / OUTLIER_FACTOR) {
      discarded.push({ line: c, reason: 'atipica' });
    } else accepted.push(c);
  }
  return { accepted, discarded };
}

export function chooseSource(accepted: PricedLine[]): Source | null {
  if (accepted.some(l => l.source === 'actual')) return 'actual';
  if (accepted.some(l => l.source === 'legacy')) return 'legacy';
  return null;
}

/** Date, then document number (renglon restarts at 1 in every document), then renglon. */
function isLater(a: PricedLine, b: PricedLine): boolean {
  if (a.fecEmis !== b.fecEmis) return a.fecEmis > b.fecEmis;
  if (a.docNum !== b.docNum) return a.docNum > b.docNum;
  return a.renglon > b.renglon;
}

export function lastPurchase(lines: PricedLine[]): PricedLine | null {
  let best: PricedLine | null = null;
  for (const l of lines) {
    if (!best || isLater(l, best)) best = l;
  }
  return best;
}

export function windowAverage(lines: PricedLine[], last: PricedLine): { avgUsd: number; count: number } {
  const from = addDaysKey(last.fecEmis, -WINDOW_DAYS);
  const inWindow = lines.filter(l => l.fecEmis >= from && l.fecEmis <= last.fecEmis);
  const qty = inWindow.reduce((s, l) => s + l.quantity, 0);
  const avgUsd = qty > 0
    ? inWindow.reduce((s, l) => s + l.priceUsd * l.quantity, 0) / qty
    : inWindow.reduce((s, l) => s + l.priceUsd, 0) / inWindow.length;
  return { avgUsd, count: inWindow.length };
}

export function perPieceUsd(
  priceUsd: number | null,
  m: Pick<MappingRow, 'unidad' | 'gramosPorPieza' | 'unidadesPorPaquete'>,
): number | null {
  if (priceUsd == null) return null;
  if (m.unidad === 'KG' && m.gramosPorPieza) return (priceUsd * m.gramosPorPieza) / 1000;
  if (m.unidadesPorPaquete) return priceUsd / m.unidadesPorPaquete;
  return null;
}
