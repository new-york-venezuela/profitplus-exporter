import { flagOf, type CellFlag } from './matriz-expected';

// Productos Matriz view: row/column trees, roll-up and flags. Pure; units are additive so every roll-up is exact.
// Flags and `expected` exist only at Tienda x SKU; rolled-up cells carry units only.

export type RowLevel = 'segmento' | 'cliente' | 'tienda';
export type ColLevel = 'linea' | 'sublinea' | 'sku';

export const NO_GROUP_LABEL = 'Sin grupo';
const NO_GROUP_ID = '__sin_grupo__';

export interface MatrizStore {
  code: string; name: string;
  clienteId: string; clienteName: string;
  segmentCode: string | null; segmentName: string | null;
  seller: { key: number; name: string } | null;
}
export interface MatrizSku { code: string; name: string; linea: string; sublinea: string }
export interface MatrizCell { store: string; sku: string; units: number; expected: number | null }
export interface MatrizData { stores: MatrizStore[]; skus: MatrizSku[]; cells: MatrizCell[] }

export interface ViewRow {
  id: string; level: RowLevel; label: string; depth: number;
  expandable: boolean; open: boolean; sellers: string[]; storeCode?: string;
}
export interface ViewCol {
  id: string; level: ColLevel; label: string; parentLabel?: string;
  expandable: boolean; open: boolean; skuCode?: string;
}
export interface ViewCell { units: number; expected?: number | null; flag?: CellFlag }
export interface MatrizView {
  rows: ViewRow[]; cols: ViewCol[]; cells: ViewCell[][];
  rowTotals: number[]; colTotals: number[]; grandTotal: number;
}

export interface MatrizViewOptions {
  rowLevel: RowLevel; colLevel: ColLevel;
  openRows: ReadonlySet<string>; openCols: ReadonlySet<string>;
  soloBajo: boolean;
}

export function canFilterBajo(rowLevel: RowLevel, colLevel: ColLevel): boolean {
  return rowLevel === 'tienda' && colLevel === 'sku';
}

const ROW_DEPTH: Record<RowLevel, number> = { segmento: 0, cliente: 1, tienda: 2 };
const COL_DEPTH: Record<ColLevel, number> = { linea: 0, sublinea: 1, sku: 2 };
const ROW_LEVELS: RowLevel[] = ['segmento', 'cliente', 'tienda'];
const COL_LEVELS: ColLevel[] = ['linea', 'sublinea', 'sku'];

interface Node<L> {
  id: string; level: L; label: string; parentLabel?: string;
  children: Node<L>[]; total: number;
  stores: MatrizStore[]; skus: string[]; storeCode?: string; skuCode?: string;
}

const cellKey = (store: string, sku: string): string => `${store}|${sku}`;

function sortNodes<L>(nodes: Node<L>[], pinLast?: (n: Node<L>) => boolean): void {
  nodes.sort((a, b) => {
    const pa = pinLast?.(a) ? 1 : 0; const pb = pinLast?.(b) ? 1 : 0;
    return pa - pb || b.total - a.total || a.label.localeCompare(b.label, 'es');
  });
  for (const n of nodes) sortNodes(n.children, pinLast);
}

function buildRowTree(stores: MatrizStore[], storeTotal: Map<string, number>): Node<RowLevel>[] {
  const segs = new Map<string, Node<RowLevel>>();
  for (const s of stores) {
    const segId = s.segmentCode ?? NO_GROUP_ID;
    let seg = segs.get(segId);
    if (!seg) {
      seg = { id: `s:${segId}`, level: 'segmento', label: s.segmentCode === null ? NO_GROUP_LABEL : (s.segmentName ?? s.segmentCode), children: [], total: 0, stores: [], skus: [] };
      segs.set(segId, seg);
    }
    let cli = seg.children.find(c => c.id === `${seg.id}|c:${s.clienteId}`);
    if (!cli) {
      cli = { id: `${seg.id}|c:${s.clienteId}`, level: 'cliente', label: s.clienteName, children: [], total: 0, stores: [], skus: [] };
      seg.children.push(cli);
    }
    const units = storeTotal.get(s.code) ?? 0;
    cli.children.push({ id: `${cli.id}|t:${s.code}`, level: 'tienda', label: s.name, children: [], total: units, stores: [s], skus: [], storeCode: s.code });
    for (const n of [seg, cli]) { n.total += units; n.stores.push(s); }
  }
  const roots = [...segs.values()];
  sortNodes(roots, n => n.id === `s:${NO_GROUP_ID}`);
  return roots;
}

function buildColTree(skus: MatrizSku[], skuTotal: Map<string, number>): Node<ColLevel>[] {
  const lines = new Map<string, Node<ColLevel>>();
  for (const k of skus) {
    let lin = lines.get(k.linea);
    if (!lin) {
      lin = { id: `l:${k.linea}`, level: 'linea', label: k.linea, children: [], total: 0, stores: [], skus: [] };
      lines.set(k.linea, lin);
    }
    let sub = lin.children.find(c => c.id === `${lin.id}|sl:${k.sublinea}`);
    if (!sub) {
      sub = { id: `${lin.id}|sl:${k.sublinea}`, level: 'sublinea', label: k.sublinea, parentLabel: k.linea, children: [], total: 0, stores: [], skus: [] };
      lin.children.push(sub);
    }
    const units = skuTotal.get(k.code) ?? 0;
    sub.children.push({ id: `${sub.id}|k:${k.code}`, level: 'sku', label: k.name, parentLabel: k.sublinea, children: [], total: units, stores: [], skus: [k.code], skuCode: k.code });
    for (const n of [lin, sub]) { n.total += units; n.skus.push(k.code); }
  }
  const roots = [...lines.values()];
  sortNodes(roots);
  return roots;
}

// A node is expanded when its depth is above the selected level, flipped by the user's open/close toggles.
function flatten<L extends string>(
  nodes: Node<L>[], depthOf: Record<L, number>, selected: L, toggled: ReadonlySet<string>,
  mode: 'tree' | 'replace',
): { node: Node<L>; expandable: boolean; open: boolean }[] {
  const out: { node: Node<L>; expandable: boolean; open: boolean }[] = [];
  const walk = (list: Node<L>[]) => {
    for (const n of list) {
      const expandable = n.children.length > 0 && depthOf[n.level] < 2;
      const open = expandable && ((depthOf[n.level] < depthOf[selected]) !== toggled.has(n.id));
      if (mode === 'tree') {
        out.push({ node: n, expandable, open });
        if (open) walk(n.children);
      } else if (open) {
        walk(n.children);
      } else {
        out.push({ node: n, expandable, open: false });
      }
    }
  };
  walk(nodes);
  return out;
}

function pairFlagged(c: MatrizCell): boolean {
  return flagOf(c.units, c.expected) !== null;
}

export function buildMatrizView(data: MatrizData, o: MatrizViewOptions): MatrizView {
  let { stores, skus, cells } = data;
  if (o.soloBajo && canFilterBajo(o.rowLevel, o.colLevel)) {
    const flagged = cells.filter(pairFlagged);
    const keepStores = new Set(flagged.map(c => c.store));
    const keepSkus = new Set(flagged.map(c => c.sku));
    stores = stores.filter(s => keepStores.has(s.code));
    skus = skus.filter(k => keepSkus.has(k.code));
    cells = cells.filter(c => keepStores.has(c.store) && keepSkus.has(c.sku));
  }

  const storeSet = new Set(stores.map(s => s.code));
  const skuSet = new Set(skus.map(k => k.code));
  const byKey = new Map<string, MatrizCell>();
  const storeTotal = new Map<string, number>();
  const skuTotal = new Map<string, number>();
  const unitsByStore = new Map<string, Map<string, number>>();
  let grandTotal = 0;
  for (const c of cells) {
    if (!storeSet.has(c.store) || !skuSet.has(c.sku)) continue;
    byKey.set(cellKey(c.store, c.sku), c);
    storeTotal.set(c.store, (storeTotal.get(c.store) ?? 0) + c.units);
    skuTotal.set(c.sku, (skuTotal.get(c.sku) ?? 0) + c.units);
    const m = unitsByStore.get(c.store) ?? new Map<string, number>();
    m.set(c.sku, c.units);
    unitsByStore.set(c.store, m);
    grandTotal += c.units;
  }

  const rowFlat = flatten(buildRowTree(stores, storeTotal), ROW_DEPTH, o.rowLevel, o.openRows, 'tree');
  const colFlat = flatten(buildColTree(skus, skuTotal), COL_DEPTH, o.colLevel, o.openCols, 'replace');

  const rows: ViewRow[] = rowFlat.map(({ node, expandable, open }) => {
    const sellers = node.level === 'segmento'
      ? []
      : [...new Set(node.stores.map(s => s.seller?.name).filter((n): n is string => !!n))].sort((a, b) => a.localeCompare(b, 'es'));
    return {
      id: node.id, level: node.level, label: node.label, depth: ROW_DEPTH[node.level],
      expandable, open, sellers, ...(node.storeCode !== undefined ? { storeCode: node.storeCode } : {}),
    };
  });
  const cols: ViewCol[] = colFlat.map(({ node, expandable, open }) => ({
    id: node.id, level: node.level, label: node.label,
    ...(node.parentLabel !== undefined ? { parentLabel: node.parentLabel } : {}),
    expandable, open, ...(node.skuCode !== undefined ? { skuCode: node.skuCode } : {}),
  }));

  const grid: ViewCell[][] = [];
  const rowTotals: number[] = [];
  rowFlat.forEach(({ node: rn }) => {
    const line: ViewCell[] = [];
    let rowTotal = 0;
    colFlat.forEach(({ node: cn }) => {
      const leaf = rn.level === 'tienda' && cn.level === 'sku';
      if (leaf) {
        const c = byKey.get(cellKey(rn.storeCode as string, cn.skuCode as string));
        line.push(c ? { units: c.units, expected: c.expected, flag: flagOf(c.units, c.expected) } : { units: 0 });
        rowTotal += c?.units ?? 0;
        return;
      }
      let units = 0;
      for (const s of rn.stores) {
        const m = unitsByStore.get(s.code);
        if (!m) continue;
        for (const k of cn.skus) units += m.get(k) ?? 0;
      }
      line.push({ units });
      rowTotal += units;
    });
    grid.push(line);
    rowTotals.push(rowTotal);
  });
  const colTotals = colFlat.map(({ node }) => node.skus.reduce((s, k) => s + (skuTotal.get(k) ?? 0), 0));

  return { rows, cols, cells: grid, rowTotals, colTotals, grandTotal };
}

export { ROW_LEVELS, COL_LEVELS };
