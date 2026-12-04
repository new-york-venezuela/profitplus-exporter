import { describe, expect, test } from 'bun:test';
import {
  buildPeerContext, expectedUnits, flagOf,
  type PeerStore, type StoreSkuUnits,
} from '../matriz-expected';

const store = (code: string, over: Partial<PeerStore> = {}): PeerStore => ({
  code, segmentCode: 'A', route: 1, inactive: false, consignment: false, ...over,
});

// Each peer buys 100 units in total: `k` of SKU K and the rest of SKU OTHER, so share(K) = k / 100.
function peerUnits(code: string, k: number): StoreSkuUnits[] {
  const out: StoreSkuUnits[] = [{ store: code, sku: 'OTHER', units: 100 - k }];
  if (k > 0) out.push({ store: code, sku: 'K', units: k });
  return out;
}

describe('expectedUnits', () => {
  test('is the store total times the median peer share (same route)', () => {
    const stores = [store('S'), ...['P1', 'P2', 'P3', 'P4', 'P5', 'P6'].map(c => store(c))];
    const shares = [10, 10, 20, 20, 30, 30]; // median share 0.2
    const units: StoreSkuUnits[] = [{ store: 'S', sku: 'OTHER', units: 100 }];
    ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'].forEach((c, i) => units.push(...peerUnits(c, shares[i])));
    expect(expectedUnits(buildPeerContext(stores, units), 'S', 'K')).toBeCloseTo(20, 6);
  });

  test('falls back to the segmento tier when the route has fewer than 5 peers', () => {
    const route2 = ['R1', 'R2'].map(c => store(c, { route: 2 }));
    const route3 = ['Q1', 'Q2', 'Q3', 'Q4'].map(c => store(c, { route: 3 }));
    const stores = [store('S', { route: 1 }), ...route2, ...route3];
    const units: StoreSkuUnits[] = [{ store: 'S', sku: 'OTHER', units: 100 }];
    [...route2, ...route3].forEach(s => units.push(...peerUnits(s.code, 20)));
    expect(expectedUnits(buildPeerContext(stores, units), 'S', 'K')).toBeCloseTo(20, 6);
  });

  test('is null when even the segmento has fewer than 5 peers', () => {
    const stores = [store('S'), store('P1'), store('P2'), store('P3'), store('P4')];
    const units = stores.flatMap(s => peerUnits(s.code, 20));
    expect(expectedUnits(buildPeerContext(stores, units), 'S', 'K')).toBeNull();
  });

  test('a store with no route uses the segmento tier directly', () => {
    const peers = ['P1', 'P2', 'P3', 'P4', 'P5'].map((c, i) => store(c, { route: i }));
    const stores = [store('S', { route: null }), ...peers];
    const units = stores.flatMap(s => peerUnits(s.code, 20));
    expect(expectedUnits(buildPeerContext(stores, units), 'S', 'K')).toBeCloseTo(20, 6);
  });

  test('is null for a store in Sin grupo, an inactive store and a consignment store', () => {
    const peers = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'].map(c => store(c));
    const odd = [
      store('NOSEG', { segmentCode: null }),
      store('INACT', { inactive: true }),
      store('CONS', { consignment: true }),
    ];
    const stores = [...odd, ...peers];
    const units = stores.flatMap(s => peerUnits(s.code, 20));
    const ctx = buildPeerContext(stores, units);
    for (const s of odd) expect(expectedUnits(ctx, s.code, 'K')).toBeNull();
  });

  test('inactive, consignment and Sin grupo stores never count as peers', () => {
    // Only 4 eligible peers: the 3 ineligible ones must not complete the minimum of 5.
    const stores = [
      store('S'), store('P1'), store('P2'), store('P3'), store('P4'),
      store('X1', { inactive: true }), store('X2', { consignment: true }), store('X3', { segmentCode: null }),
    ];
    const units = stores.flatMap(s => peerUnits(s.code, 20));
    expect(expectedUnits(buildPeerContext(stores, units), 'S', 'K')).toBeNull();
  });

  test('the store itself is never its own peer', () => {
    // 5 other peers share 0 of K; S buys 100% of K. If S counted, the median of 6 would still be 0, so use
    // 4 zero peers + 1 high peer + S high: excluding S the median is 0, including S it would be 0.5/.. > 0.
    const stores = ['S', 'P1', 'P2', 'P3', 'P4', 'P5'].map(c => store(c));
    const units: StoreSkuUnits[] = [
      { store: 'S', sku: 'K', units: 100 },
      ...peerUnits('P1', 0), ...peerUnits('P2', 0), ...peerUnits('P3', 0),
      ...peerUnits('P4', 100), ...peerUnits('P5', 100),
    ];
    // peers shares: 0,0,0,1,1 -> median 0; with S included (0,0,0,1,1,1) the median would be 0.5.
    expect(expectedUnits(buildPeerContext(stores, units), 'S', 'K')).toBe(0);
  });

  test('peers that buy none of K count as share 0', () => {
    const stores = [store('S'), ...['P1', 'P2', 'P3', 'P4', 'P5', 'P6'].map(c => store(c))];
    const units: StoreSkuUnits[] = [{ store: 'S', sku: 'OTHER', units: 100 }];
    ['P1', 'P2'].forEach(c => units.push(...peerUnits(c, 50)));
    ['P3', 'P4', 'P5', 'P6'].forEach(c => units.push(...peerUnits(c, 0)));
    expect(expectedUnits(buildPeerContext(stores, units), 'S', 'K')).toBe(0);
  });

  test('stores of other segmentos do not change the result', () => {
    const base = [store('S'), ...['P1', 'P2', 'P3', 'P4', 'P5'].map(c => store(c))];
    const baseUnits = [{ store: 'S', sku: 'OTHER', units: 100 }, ...base.slice(1).flatMap(s => peerUnits(s.code, 20))];
    const noise = ['N1', 'N2', 'N3'].map(c => store(c, { segmentCode: 'B' }));
    const noiseUnits = noise.flatMap(s => peerUnits(s.code, 90));
    const a = expectedUnits(buildPeerContext(base, baseUnits), 'S', 'K');
    const b = expectedUnits(buildPeerContext([...base, ...noise], [...baseUnits, ...noiseUnits]), 'S', 'K');
    expect(b).toBe(a);
  });
});

describe('flagOf', () => {
  test('0 units with expected >= 1 is sin_compras', () => expect(flagOf(0, 10)).toBe('sin_compras'));
  test('under 50% of expected is bajo', () => expect(flagOf(4, 10)).toBe('bajo'));
  test('exactly 50% is not flagged', () => expect(flagOf(5, 10)).toBeNull());
  test('expected under 1 is never flagged', () => expect(flagOf(0, 0.9)).toBeNull());
  test('null expected is never flagged', () => expect(flagOf(3, null)).toBeNull());
});

describe('expectedUnits at production scale', () => {
  test('600 stores x 300 SKUs in one segmento and route are computed in well under two seconds', () => {
    const stores: PeerStore[] = [];
    const units: StoreSkuUnits[] = [];
    for (let i = 0; i < 600; i++) {
      stores.push(store(`S${i}`));
      for (let k = 0; k < 200; k++) units.push({ store: `S${i}`, sku: `K${(i + k) % 300}`, units: 1 + ((i * k) % 9) });
    }
    const ctx = buildPeerContext(stores, units);
    const t0 = performance.now();
    let checksum = 0;
    for (const s of stores) for (let k = 0; k < 300; k++) checksum += expectedUnits(ctx, s.code, `K${k}`) ?? 0;
    const ms = performance.now() - t0;
    expect(checksum).toBeGreaterThan(0);
    expect(ms).toBeLessThan(2000);
  });
});
