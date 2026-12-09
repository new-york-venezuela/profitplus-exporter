// Workbook "categoría" = Dim_Product.LineName, read dynamically (today Panaderia, Pasteleria, Pizza;
// Navidad appears by itself once it has sales). Fresco/Congelado (CategoryName) is NOT a level here.
export const OTHER_LINE_LABEL = 'Otros';
export const DEFAULT_MAX_VISIBLE_LINES = 6;

export interface Dual { bs: number; usd: number | null }
export interface LineAmount { line: string | null; sales: Dual }
/** `share` is the share of brutas. `returns` is the line's devoluciones (zero Dual when none), so net = sales - returns. */
export interface MixSegment { line: string; share: number; sales: Dual; returns: Dual }

function realName(line: string | null): string | null {
  const n = line?.trim();
  return n ? n : null;
}

export function chooseVisibleLines(lines: readonly LineAmount[], max: number = DEFAULT_MAX_VISIBLE_LINES): string[] {
  const totals = new Map<string, number>();
  for (const l of lines) {
    const name = realName(l.line);
    if (!name || !(l.sales.bs > 0)) continue;
    totals.set(name, (totals.get(name) ?? 0) + l.sales.bs);
  }
  return [...totals]
    .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
    .slice(0, max)
    .map(([name]) => name);
}

function addInto(acc: { bs: number; usd: number | null }, d: Dual): void {
  acc.bs += d.bs;
  if (d.usd !== null) acc.usd = (acc.usd ?? 0) + d.usd;
}

const ZERO: Dual = { bs: 0, usd: 0 };

export function bucketCategoryMix(
  lines: readonly LineAmount[], visible: readonly string[], returnLines: readonly { line: string | null; returns: Dual }[] = [],
): MixSegment[] {
  const visibleSet = new Set(visible);
  const byLine = new Map<string, { bs: number; usd: number | null }>();
  const other = { bs: 0, usd: null as number | null };
  let total = 0;
  for (const l of lines) {
    if (!(l.sales.bs > 0)) continue;
    total += l.sales.bs;
    const name = realName(l.line);
    if (name && visibleSet.has(name)) {
      const acc = byLine.get(name) ?? { bs: 0, usd: null };
      addInto(acc, l.sales);
      byLine.set(name, acc);
    } else {
      addInto(other, l.sales);
    }
  }
  if (total <= 0) return [];
  // Returns follow the same bucketing; a line with returns but no sales this month still gets a segment (share 0)
  // so the net per line adds up to the root's net.
  const retBy = new Map<string, { bs: number; usd: number | null }>();
  const retOther = { bs: 0, usd: null as number | null };
  for (const r of returnLines) {
    const name = realName(r.line);
    if (name && visibleSet.has(name)) {
      const acc = retBy.get(name) ?? { bs: 0, usd: null };
      addInto(acc, r.returns);
      retBy.set(name, acc);
    } else {
      addInto(retOther, r.returns);
    }
  }
  const segments: MixSegment[] = visible
    .filter(name => byLine.has(name) || retBy.has(name))
    .map(name => ({
      line: name, share: (byLine.get(name)?.bs ?? 0) / total,
      sales: byLine.get(name) ?? { bs: 0, usd: 0 }, returns: retBy.get(name) ?? ZERO,
    }));
  if (other.bs > 0 || retOther.bs !== 0) {
    segments.push({
      line: OTHER_LINE_LABEL, share: other.bs / total, sales: other.bs > 0 ? other : { bs: 0, usd: 0 },
      returns: retOther.bs !== 0 || retOther.usd !== null ? retOther : ZERO,
    });
  }
  return segments;
}
