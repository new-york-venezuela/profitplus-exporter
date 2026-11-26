// Pure CxC retención rules (IVA withholding by special taxpayers). No I/O.
// Spec: docs/superpowers/specs/2026-11-26-cxc-iva-retenciones-design.md

export const RETENTION_RATE = 0.75;

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function expectedRetention(vat: number | null, isAgent: boolean): number | null {
  if (!isAgent || vat === null) return null;
  return round2(vat * RETENTION_RATE);
}

export interface InvoiceInput {
  saldo: number;
  subtotal: number | null;
  vat: number | null;
  isAgent: boolean;
  retentionReceived: number | null;
}

export interface InvoiceSplit {
  expected: number | null;
  received: number | null;
  pending: number | null;
  cash: number;
  missing: boolean;
}

export function splitInvoice(i: InvoiceInput): InvoiceSplit {
  const expected = expectedRetention(i.vat, i.isAgent);
  if (expected === null) {
    return { expected: null, received: null, pending: null, cash: i.saldo, missing: false };
  }
  const received = i.retentionReceived ?? 0;
  const pending = Math.max(0, round2(expected - received));
  return {
    expected,
    received,
    pending,
    cash: Math.max(0, round2(i.saldo - pending)),
    missing: expected > 0 && received === 0,
  };
}

function monthIndex(iso: string): number {
  return Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7));
}

// Each month boundary after the invoice's month is one more monthly VAT
// declaration of devaluation (deadline = end of the invoice's month).
export function monthsLate(invoiceDate: string, referenceDate: string): number {
  return Math.max(0, monthIndex(referenceDate) - monthIndex(invoiceDate));
}

export type LateBucket = 'en_plazo' | '1' | '2' | '3+';

export function lateBucket(months: number): LateBucket {
  if (months <= 0) return 'en_plazo';
  if (months === 1) return '1';
  if (months === 2) return '2';
  return '3+';
}

export function weightedRetentionDso(rows: { received: number; days: number }[]): number | null {
  const total = rows.reduce((s, r) => s + r.received, 0);
  if (total <= 0) return null;
  return rows.reduce((s, r) => s + r.received * r.days, 0) / total;
}
