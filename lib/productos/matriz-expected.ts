import { MIN_PEERS } from '../prospect/peers';

// Expected units for the Productos Matriz view. Pure; the SQL that feeds it lives in matriz-queries.ts.
// expected(S, K) = totalUnits(S) x median over peers P of units(P, K) / totalUnits(P).
// Spec: docs/superpowers/specs/2026-12-04-productos-matriz-tienda-producto-design.md

export const GAP_THRESHOLD = 0.5;
export const MIN_EXPECTED_UNITS = 1;

export interface PeerStore {
  code: string;
  segmentCode: string | null;
  route: number | null;
  inactive: boolean;
  consignment: boolean;
}

export interface StoreSkuUnits { store: string; sku: string; units: number }

export type CellFlag = 'bajo' | 'sin_compras' | null;

interface PeerEntry { code: string; total: number; skus: Map<string, number> }

export interface PeerContext {
  stores: Map<string, PeerStore>;
  totals: Map<string, number>;
  skuUnits: Map<string, Map<string, number>>;
  bySegment: Map<string, PeerEntry[]>;
  byRoute: Map<string, PeerEntry[]>;
}

const routeKey = (segment: string, route: number): string => `${segment}|${route}`;

function eligible(s: PeerStore): boolean {
  return !s.inactive && !s.consignment && s.segmentCode !== null;
}

export function buildPeerContext(stores: PeerStore[], units: StoreSkuUnits[]): PeerContext {
  const totals = new Map<string, number>();
  const skuUnits = new Map<string, Map<string, number>>();
  for (const u of units) {
    totals.set(u.store, (totals.get(u.store) ?? 0) + u.units);
    const m = skuUnits.get(u.store) ?? new Map<string, number>();
    m.set(u.sku, (m.get(u.sku) ?? 0) + u.units);
    skuUnits.set(u.store, m);
  }
  const storeMap = new Map<string, PeerStore>();
  const bySegment = new Map<string, PeerEntry[]>();
  const byRoute = new Map<string, PeerEntry[]>();
  for (const s of stores) {
    storeMap.set(s.code, s);
    const total = totals.get(s.code) ?? 0;
    if (!eligible(s) || total <= 0 || s.segmentCode === null) continue;
    const entry: PeerEntry = { code: s.code, total, skus: skuUnits.get(s.code) ?? new Map() };
    const seg = bySegment.get(s.segmentCode) ?? [];
    seg.push(entry);
    bySegment.set(s.segmentCode, seg);
    if (s.route !== null) {
      const key = routeKey(s.segmentCode, s.route);
      const r = byRoute.get(key) ?? [];
      r.push(entry);
      byRoute.set(key, r);
    }
  }
  return { stores: storeMap, totals, skuUnits, bySegment, byRoute };
}

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 === 1 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export function expectedUnits(ctx: PeerContext, storeCode: string, sku: string): number | null {
  const s = ctx.stores.get(storeCode);
  if (!s || !eligible(s) || s.segmentCode === null) return null;
  const others = (list: PeerEntry[] | undefined): PeerEntry[] => (list ?? []).filter(p => p.code !== storeCode);

  let peers = s.route !== null ? others(ctx.byRoute.get(routeKey(s.segmentCode, s.route))) : [];
  if (peers.length < MIN_PEERS) peers = others(ctx.bySegment.get(s.segmentCode));
  if (peers.length < MIN_PEERS) return null;

  const total = ctx.totals.get(storeCode) ?? 0;
  return total * median(peers.map(p => (p.skus.get(sku) ?? 0) / p.total));
}

export function flagOf(units: number, expected: number | null): CellFlag {
  if (expected === null || expected < MIN_EXPECTED_UNITS) return null;
  if (units <= 0) return 'sin_compras';
  return units < GAP_THRESHOLD * expected ? 'bajo' : null;
}
