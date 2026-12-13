import { screen } from '../../../../test/dom-setup';
import { afterEach, describe, expect, mock, test } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { Patch } from '@/lib/production/validators';
import { fixture } from './fixture';

const { OpportunitiesView } = await import('../components/opportunities-view');
afterEach(cleanup);

describe('OpportunitiesView', () => {
  test('lists under-buying stores and marks them without touching quantities', () => {
    const patch = mock(async (_p: Patch) => true);
    render(<OpportunitiesView plan={fixture()} patch={patch} />);
    screen.getByText('Alfa');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Avisar al vendedor de Alfa: Pan Blanco' }));
    expect(patch).toHaveBeenCalledWith({ action: 'flag', customerCode: 'C1', sku: 'A', on: true });
  });
  test('locked once approved, and says so when there are none', () => {
    render(<OpportunitiesView plan={fixture({ status: 'approved' })} patch={async () => true} />);
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
    cleanup();
    render(<OpportunitiesView plan={fixture({ opportunities: [] })} patch={async () => true} />);
    screen.getByText(/No hay tiendas/);
  });
});
