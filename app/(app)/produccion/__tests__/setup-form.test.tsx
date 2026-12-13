import { screen } from '../../../../test/dom-setup';
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';

const { default: userEvent } = await import('@testing-library/user-event');
const { SetupForm } = await import('../components/setup-form');

const options = {
  skus: [{ code: 'A', name: 'Pan Blanco' }, { code: 'B', name: 'Baguette' }], savedSkus: ['A'],
  bakeDate: '2026-12-14', deliveryDates: ['2026-12-15', '2026-12-16'], plans: [],
};
const posted: unknown[] = [];
let postResponse = { status: 201, body: { id: 7 } as Record<string, unknown> };
beforeEach(() => {
  posted.length = 0;
  postResponse = { status: 201, body: { id: 7 } };
  globalThis.fetch = mock(async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json(options);
    posted.push(JSON.parse(String(init.body)));
    return Response.json(postResponse.body, { status: postResponse.status });
  }) as unknown as typeof fetch;
});
afterEach(cleanup);

describe('SetupForm', () => {
  test('posts the saved SKUs and default dates, then opens the plan', async () => {
    const onOpen = mock((_id: number) => {});
    render(<SetupForm onOpen={onOpen} />);
    await waitFor(() => screen.getByLabelText('Pan Blanco'));
    fireEvent.click(screen.getByRole('button', { name: 'Generar sugerencia' }));
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith(7));
    expect(posted).toEqual([{ bakeDate: '2026-12-14', deliveryDates: ['2026-12-15', '2026-12-16'], skus: [{ code: 'A', name: 'Pan Blanco' }] }]);
  });
  test('a duplicate bake date is announced, not silently opened', async () => {
    postResponse = { status: 409, body: { error: 'Ya existe un plan para esa fecha de horneado', planId: 3 } };
    const onOpen = mock((_id: number) => {});
    render(<SetupForm onOpen={onOpen} />);
    await waitFor(() => screen.getByLabelText('Pan Blanco'));
    fireEvent.click(screen.getByRole('button', { name: 'Generar sugerencia' }));
    await waitFor(() => screen.getByText('Ya existe un plan para esa fecha de horneado'));
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Abrir plan existente' }));
    expect(onOpen).toHaveBeenCalledWith(3);
  });
  test('changing the bake date resets the delivery dates', async () => {
    render(<SetupForm onOpen={() => {}} />);
    await waitFor(() => screen.getByLabelText('Pan Blanco'));
    await userEvent.clear(screen.getByLabelText('Fecha de horneado'));
    await userEvent.type(screen.getByLabelText('Fecha de horneado'), '2026-12-18');
    await waitFor(() => expect((screen.getByLabelText('Entrega 1') as HTMLInputElement).value).toBe('2026-12-21'));
    expect(screen.queryByLabelText('Entrega 2')).toBeNull();
  });
  test('a delivery date can be removed', async () => {
    render(<SetupForm onOpen={() => {}} />);
    await waitFor(() => screen.getByLabelText('Pan Blanco'));
    fireEvent.click(screen.getByRole('button', { name: 'Quitar entrega 2' }));
    expect(screen.queryByLabelText('Entrega 2')).toBeNull();
  });
  test('shows the server error', async () => {
    postResponse = { status: 500, body: { error: 'No se pudo generar la sugerencia' } };
    render(<SetupForm onOpen={() => {}} />);
    await waitFor(() => screen.getByLabelText('Pan Blanco'));
    fireEvent.click(screen.getByRole('button', { name: 'Generar sugerencia' }));
    await waitFor(() => screen.getByText('No se pudo generar la sugerencia'));
  });
});
