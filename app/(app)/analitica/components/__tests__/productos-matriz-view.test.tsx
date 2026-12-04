import { screen } from '../../../../../test/dom-setup';
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MatrizData } from '@/lib/productos/matriz';
import type { MatrizParams } from '../../lib/matriz-params';
import type { ProductosParams } from '../../lib/productos-params';

const { default: MatrizPanel } = await import('../productos/matriz/matriz-view');

afterEach(cleanup);

const DATA: MatrizData = {
  stores: [
    { code: 's1', name: 'Tienda 1', clienteId: 'C1', clienteName: 'Cadena 1', segmentCode: 'X', segmentName: 'Tipo X', seller: { key: 1, name: 'Juan' } },
  ],
  skus: [{ code: 'k1', name: 'Pan 1', linea: 'Panes', sublinea: 'Pan A' }],
  cells: [{ store: 's1', sku: 'k1', units: 3, expected: 12 }],
};

let matrizResponse: () => Response = () => Response.json(DATA);
const urls: string[] = [];

beforeEach(() => {
  urls.length = 0;
  matrizResponse = () => Response.json(DATA);
  globalThis.fetch = mock(async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    if (url.includes('vendedores=1')) return Response.json({ vendedores: [{ value: '1', label: 'Juan' }] });
    if (url.includes('rutas=1')) return Response.json({ rutas: [{ value: '1', label: 'Ruta 1' }] });
    return matrizResponse();
  }) as unknown as typeof fetch;
});

const params: ProductosParams = {
  nivel: 'linea', metric: 'ventas', tienda: null, categoria: null, lineas: [], sublineas: [], grupo: null, q: '',
  vista: 'matriz',
};
const matriz: MatrizParams = { mfilas: 'segmento', mcols: 'linea', vendedor: null, ruta: null, bajo: false };

function renderPanel(over: { dateRange?: string; matriz?: Partial<MatrizParams> } = {}) {
  const onMatrizChange = mock((_p: Partial<MatrizParams>) => {});
  const onParamsChange = mock((_p: Partial<ProductosParams>) => {});
  const props = {
    dateRange: over.dateRange ?? '12m', params, onParamsChange, matriz: { ...matriz, ...over.matriz }, onMatrizChange,
    tiendas: [], categorias: [], lineaOptions: [], sublineaOptions: [], grupoOptions: [],
  };
  const utils = render(<MatrizPanel {...props} />);
  return { onMatrizChange, onParamsChange, props, ...utils };
}

describe('MatrizPanel', () => {
  test('shows Cargando… and then the table', async () => {
    renderPanel();
    expect(screen.getByText('Cargando…')).toBeTruthy();
    expect(await screen.findByText('Tipo X')).toBeTruthy();
  });

  test('requests the matrix with the shared filters plus vendedor and ruta', async () => {
    renderPanel({ matriz: { vendedor: '1', ruta: '3' } });
    await screen.findByText('Tipo X');
    const url = urls.find(u => u.includes('section=matriz'))!;
    expect(url).toContain('dateRange=12m');
    expect(url).toContain('vendedor=1');
    expect(url).toContain('ruta=3');
  });

  test('a too_large response shows the refine-filters message with the counts and no table', async () => {
    matrizResponse = () => Response.json({ error: 'x', code: 'too_large', stores: 900, skus: 400, limit: 60000 }, { status: 422 });
    renderPanel();
    const msg = await screen.findByText(/Refina los filtros/);
    expect(msg.textContent).toContain('900');
    expect(msg.textContent).toContain('400');
    expect(msg.textContent).toContain('60.000');
    expect(screen.queryByRole('table')).toBeNull();
  });

  test('a generic error shows the message', async () => {
    matrizResponse = () => Response.json({ error: 'Error al consultar el Data Warehouse' }, { status: 500 });
    renderPanel();
    expect(await screen.findByText('Error al consultar el Data Warehouse')).toBeTruthy();
  });

  test('level selectors call onMatrizChange', async () => {
    const { onMatrizChange } = renderPanel();
    await screen.findByText('Tipo X');
    await userEvent.click(screen.getByRole('button', { name: 'Tienda' }));
    expect(onMatrizChange).toHaveBeenCalledWith({ mfilas: 'tienda' });
    await userEvent.click(screen.getByRole('button', { name: 'SKU' }));
    expect(onMatrizChange).toHaveBeenCalledWith({ mcols: 'sku' });
  });

  test('"Solo bajo lo esperado" is disabled unless rows are Tienda and columns are SKU', async () => {
    const first = renderPanel();
    await screen.findByText('Tipo X');
    expect((screen.getByLabelText('Solo bajo lo esperado') as HTMLInputElement).disabled).toBe(true);
    first.unmount();
    renderPanel({ matriz: { mfilas: 'tienda', mcols: 'sku' } });
    await screen.findByText('Pan 1');
    const box = screen.getByLabelText('Solo bajo lo esperado') as HTMLInputElement;
    expect(box.disabled).toBe(false);
    const { onMatrizChange } = renderPanel({ matriz: { mfilas: 'tienda', mcols: 'sku' } });
    await userEvent.click(screen.getAllByLabelText('Solo bajo lo esperado')[1]);
    expect(onMatrizChange).toHaveBeenCalledWith({ bajo: true });
  });

  test('vendedor and ruta options are fetched and their selectors are present', async () => {
    renderPanel();
    await screen.findByText('Tipo X');
    await waitFor(() => {
      expect(urls.some(u => u.includes('vendedores=1'))).toBe(true);
      expect(urls.some(u => u.includes('rutas=1'))).toBe(true);
    });
    expect(screen.getByLabelText('Vendedor')).toBeTruthy();
    expect(screen.getByLabelText('Ruta')).toBeTruthy();
  });

  test('ranges under 28 days show the short-range hint; longer ranges do not', async () => {
    const short = renderPanel({ dateRange: 'custom:2026-10-01:2026-10-10' });
    await screen.findByText('Tipo X');
    expect(screen.getByText(/poco fiables en rangos cortos/)).toBeTruthy();
    short.unmount();
    renderPanel({ dateRange: '12m' });
    await screen.findByText('Tipo X');
    expect(screen.queryByText(/poco fiables en rangos cortos/)).toBeNull();
  });

  test('the title states that units are gross', async () => {
    renderPanel();
    await screen.findByText('Tipo X');
    expect(screen.getByTitle(/brutas/i)).toBeTruthy();
  });

  test('expanding a row reveals its children, and changing a level resets the open nodes', async () => {
    const { rerender, props } = renderPanel();
    await screen.findByText('Tipo X');
    expect(screen.queryByText('Cadena 1')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Expandir Tipo X' }));
    expect(await screen.findByText('Cadena 1')).toBeTruthy();
    // Rows at cliente level: Tipo X is expanded by default; a stale toggle would collapse it again.
    rerender(<MatrizPanel {...props} matriz={{ ...matriz, mfilas: 'cliente' }} />);
    expect(await screen.findByText('Cadena 1')).toBeTruthy();
  });

  test('the CSV button is present once data has loaded', async () => {
    renderPanel();
    await screen.findByText('Tipo X');
    expect(screen.getByRole('button', { name: /Exportar CSV/ })).toBeTruthy();
  });
});
