import { screen } from '../../../../../test/dom-setup';
import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import type { CxcRetentionOverview } from '../../types';

const { RetentionPanel } = await import('../cxc/retention-panel');
afterEach(cleanup);

const data: CxcRetentionOverview = {
  openInvoices: 5,
  invoicesWithoutRetention: 3,
  subtotal: { bs: 1000, usd: null },
  vat: { bs: 160, usd: null },
  cashPending: { bs: 1040, usd: null },
  retentionPending: { bs: 120, usd: null },
  lateBuckets: [
    { bucket: 'en_plazo', count: 1, amount: { bs: 10, usd: null } },
    { bucket: '1', count: 2, amount: { bs: 30, usd: null } },
    { bucket: '2', count: 0, amount: { bs: 0, usd: 0 } },
    { bucket: '3+', count: 4, amount: { bs: 80, usd: null } },
  ],
  dso: { days: 25, pctInMonth: 0.5, invoices: 4 },
  dsoTrend: [{ month: '2026-09', days: 10, pctInMonth: 1, invoices: 2 }],
};

describe('RetentionPanel', () => {
  test('lists the four delay buckets with their invoice counts', () => {
    render(<RetentionPanel data={data} currency="bs" />);
    expect(screen.getByText('En plazo')).toBeTruthy();
    expect(screen.getByText('1 mes de atraso')).toBeTruthy();
    expect(screen.getByText('2 meses de atraso')).toBeTruthy();
    expect(screen.getByText('3+ meses de atraso')).toBeTruthy();
    expect(screen.getByText('4 facturas')).toBeTruthy();
    expect(screen.getByText('Bs. 80')).toBeTruthy();
  });

  test('USD with no rate reads Sin datos for non-empty buckets; a truly empty bucket is $0', () => {
    render(<RetentionPanel data={data} currency="usd" />);
    expect(screen.getAllByText('Sin datos')).toHaveLength(3);
    expect(screen.getAllByText('$0')).toHaveLength(1);
  });

  test('null data shows the empty state', () => {
    render(<RetentionPanel data={null} currency="bs" />);
    expect(screen.getByText('Sin datos disponibles todavía.')).toBeTruthy();
  });
});
