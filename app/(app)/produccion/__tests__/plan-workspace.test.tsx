import { screen } from '../../../../test/dom-setup';
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fixture } from './fixture';

const { PlanWorkspace } = await import('../components/plan-workspace');

const calls: { method: string; body?: { action: string } }[] = [];
let failLines = false;
let served = fixture();
let holdApprove: (() => void) | null = null;
let hold = false;
beforeEach(() => {
  calls.length = 0; served = fixture(); failLines = false; hold = false; holdApprove = null;
  globalThis.fetch = mock(async (_url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, body });
    if (body?.action === 'quantity' && failLines) return Response.json({ error: 'No se pudo guardar' }, { status: 500 });
    if (body?.action === 'approve' && hold) await new Promise<void>(r => { holdApprove = r; });
    return Response.json(method === 'DELETE' ? { ok: true } : served);
  }) as unknown as typeof fetch;
});
afterEach(cleanup);

const open = async (onBack = () => {}, isAdmin = false) => {
  render(<PlanWorkspace planId={1} isAdmin={isAdmin} onBack={onBack} />);
  await waitFor(() => screen.getByRole('button', { name: '1. Cantidades' }));
};
const actions = () => calls.map(c => c.body?.action).filter(Boolean);

describe('PlanWorkspace', () => {
  test('a failed save stays visible and blocks approval until dismissed', async () => {
    failLines = true;
    await open();
    const field = screen.getByLabelText('Hornear, Pan Blanco');
    await userEvent.clear(field);
    await userEvent.type(field, '9');
    await userEvent.click(screen.getByRole('button', { name: 'Aprobar y crear orden' }));
    await waitFor(() => screen.getByText(/No se pudo guardar/));
    expect(actions()).toEqual(['quantity']);
    await userEvent.click(screen.getByRole('button', { name: 'Entendido' }));
    await userEvent.click(screen.getByRole('button', { name: 'Aprobar y crear orden' }));
    await waitFor(() => expect(actions()).toEqual(['quantity', 'approve']));
  });
  test('approve cannot be sent twice while pending', async () => {
    hold = true;
    await open();
    const button = screen.getByRole('button', { name: 'Aprobar y crear orden' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(holdApprove).not.toBeNull());
    expect(actions()).toEqual(['approve']);
    hold = false;
    holdApprove!();
    await new Promise(r => setTimeout(r, 30));
    expect(actions()).toEqual(['approve']);
  });
  test('a never-approved draft can be deleted after confirming', async () => {
    const onBack = mock(() => {});
    await open(onBack);
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar borrador' }));
    expect(calls.some(c => c.method === 'DELETE')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Sí, eliminar' }));
    await waitFor(() => expect(onBack).toHaveBeenCalled());
  });
  test('only an admin can delete an order, and is told the number will not be reused', async () => {
    served = fixture({ status: 'approved', orderNumber: 1 });
    await open();
    expect(screen.queryByRole('button', { name: /Eliminar/ })).toBeNull();
    cleanup();
    const onBack = mock(() => {});
    await open(onBack, true);
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar orden' }));
    screen.getByText(/OP-0001.*no se volverá a usar/);
    fireEvent.click(screen.getByRole('button', { name: 'Sí, eliminar' }));
    await waitFor(() => expect(onBack).toHaveBeenCalled());
  });
});
