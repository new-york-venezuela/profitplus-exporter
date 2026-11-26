// Pure comparison used by scripts/cxc-retention-reconcile.ts (ERP vs DWH snapshot totals). No I/O.
export interface Totals {
  invoices: number;
  subtotal: number;
  vat: number;
  retentionPending: number;
}
export interface Groups {
  agent: Totals;
  nonAgent: Totals;
}
export interface Difference {
  group: keyof Groups;
  metric: keyof Totals;
  erp: number;
  dwh: number;
}

const METRICS: (keyof Totals)[] = ['invoices', 'subtotal', 'vat', 'retentionPending'];

export function compareTotals(erp: Groups, dwh: Groups, tolerance: number): Difference[] {
  const out: Difference[] = [];
  for (const group of ['agent', 'nonAgent'] as const) {
    for (const metric of METRICS) {
      if (Math.abs(erp[group][metric] - dwh[group][metric]) > tolerance) {
        out.push({ group, metric, erp: erp[group][metric], dwh: dwh[group][metric] });
      }
    }
  }
  return out;
}
