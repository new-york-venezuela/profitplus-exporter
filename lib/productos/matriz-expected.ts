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
  /** Sorted nonzero shares per peer group, built once per group (self-exclusion is applied at read time). */
  groups: Map<string, Group>;
  /** Per-store resolution (null = no valid peer group). */
  stores_: Map<string, StorePeers | null>;
}

interface Group {
  /** Number of eligible stores in the group, the store itself included when it is one of them. */
  n: number;
  /** Per SKU: the NONZERO shares of the group's stores, ascending. The other stores are the n - length zeros. */
  nonzero: Map<string, number[]>;
}

interface StorePeers {
  group: Group;
  /** The store's own entry when it belongs to the group (it is then removed from the median). */
  self: { skus: Map<string, number>; total: number } | null;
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
  return { stores: storeMap, totals, skuUnits, bySegment, byRoute, groups: new Map(), stores_: new Map() };
}

function buildGroup(entries: PeerEntry[]): Group {
  const nonzero = new Map<string, number[]>();
  for (const p of entries) {
    for (const [sku, units] of p.skus) {
      if (units <= 0) continue;
      const list = nonzero.get(sku) ?? [];
      list.push(units / p.total);
      nonzero.set(sku, list);
    }
  }
  for (const list of nonzero.values()) list.sort((a, b) => a - b);
  return { n: entries.length, nonzero };
}

function groupOf(ctx: PeerContext, key: string, entries: PeerEntry[]): Group {
  let g = ctx.groups.get(key);
  if (!g) { g = buildGroup(entries); ctx.groups.set(key, g); }
  return g;
}

function resolvePeers(ctx: PeerContext, storeCode: string): StorePeers | null {
  const s = ctx.stores.get(storeCode);
  if (!s || !eligible(s) || s.segmentCode === null) return null;
  const total = ctx.totals.get(storeCode) ?? 0;
  const self = total > 0 ? { skus: ctx.skuUnits.get(storeCode) ?? new Map<string, number>(), total } : null;
  const selfCount = self ? 1 : 0;

  if (s.route !== null) {
    const entries = ctx.byRoute.get(routeKey(s.segmentCode, s.route)) ?? [];
    if (entries.length - selfCount >= MIN_PEERS) return { group: groupOf(ctx, `r:${routeKey(s.segmentCode, s.route)}`, entries), self };
  }
  const entries = ctx.bySegment.get(s.segmentCode) ?? [];
  if (entries.length - selfCount >= MIN_PEERS) return { group: groupOf(ctx, `s:${s.segmentCode}`, entries), self };
  return null;
}

/** First index whose value is >= x in an ascending array. */
function lowerBound(a: number[], x: number): number {
  let lo = 0; let hi = a.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (a[mid] < x) lo = mid + 1; else hi = mid; }
  return lo;
}

/** Median of the group's shares for one SKU with the store itself removed. */
function medianExcludingSelf(peers: StorePeers, sku: string): number {
  const nz = peers.group.nonzero.get(sku) ?? [];
  const n = peers.group.n;
  let count = n; let zeros = n - nz.length; let at: (i: number) => number;
  if (peers.self === null) {
    at = i => (i < zeros ? 0 : nz[i - zeros]);
  } else {
    count = n - 1;
    const share = (peers.self.skus.get(sku) ?? 0) / peers.self.total;
    if (share > 0) {
      const pos = lowerBound(nz, share);
      at = i => (i < zeros ? 0 : (i - zeros < pos ? nz[i - zeros] : nz[i - zeros + 1]));
    } else {
      zeros -= 1;
      at = i => (i < zeros ? 0 : nz[i - zeros]);
    }
  }
  const mid = Math.floor(count / 2);
  return count % 2 === 1 ? at(mid) : (at(mid - 1) + at(mid)) / 2;
}

export function expectedUnits(ctx: PeerContext, storeCode: string, sku: string): number | null {
  let peers = ctx.stores_.get(storeCode);
  if (peers === undefined) {
    peers = resolvePeers(ctx, storeCode);
    ctx.stores_.set(storeCode, peers);
  }
  if (peers === null) return null;
  return (ctx.totals.get(storeCode) ?? 0) * medianExcludingSelf(peers, sku);
}

export function flagOf(units: number, expected: number | null): CellFlag {
  if (expected === null || expected < MIN_EXPECTED_UNITS) return null;
  if (units <= 0) return 'sin_compras';
  return units < GAP_THRESHOLD * expected ? 'bajo' : null;
}
