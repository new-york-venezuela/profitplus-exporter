import { describe, expect, test } from 'bun:test';
import { applyMatrizParams, parseMatrizParams } from '../matriz-params';

const sp = (qs: string) => new URLSearchParams(qs);

describe('parseMatrizParams', () => {
  test('defaults', () => {
    expect(parseMatrizParams(sp(''))).toEqual({ mfilas: 'segmento', mcols: 'linea', vendedor: null, ruta: null, bajo: false });
  });
  test('reads valid values', () => {
    expect(parseMatrizParams(sp('mfilas=tienda&mcols=sku&vendedor=12&ruta=3&bajo=1'))).toEqual({
      mfilas: 'tienda', mcols: 'sku', vendedor: '12', ruta: '3', bajo: true,
    });
  });
  test('garbled levels fall back to defaults; blank vendedor/ruta are null', () => {
    const p = parseMatrizParams(sp('mfilas=zzz&mcols=foo&vendedor=&ruta= '));
    expect(p).toEqual({ mfilas: 'segmento', mcols: 'linea', vendedor: null, ruta: null, bajo: false });
  });
  test('bajo is ignored unless rows are tienda and columns are sku', () => {
    expect(parseMatrizParams(sp('bajo=1')).bajo).toBe(false);
    expect(parseMatrizParams(sp('mfilas=tienda&bajo=1')).bajo).toBe(false);
    expect(parseMatrizParams(sp('mfilas=tienda&mcols=sku&bajo=1')).bajo).toBe(true);
  });
});

describe('applyMatrizParams', () => {
  test('omits defaults and keeps unrelated params', () => {
    const out = applyMatrizParams(sp('tab=productos&dateRange=30d&nivel=sku&q=pan'), { mfilas: 'cliente' });
    expect(out.get('mfilas')).toBe('cliente');
    expect(out.has('mcols')).toBe(false);
    for (const k of ['tab', 'dateRange', 'nivel', 'q']) expect(out.has(k)).toBe(true);
    expect(applyMatrizParams(out, { mfilas: 'segmento' }).has('mfilas')).toBe(false);
  });
  test('bajo is stripped when the levels do not allow it', () => {
    expect(applyMatrizParams(sp(''), { bajo: true }).has('bajo')).toBe(false);
    const ok = applyMatrizParams(sp(''), { mfilas: 'tienda', mcols: 'sku', bajo: true });
    expect(ok.get('bajo')).toBe('1');
    // Changing a level that makes bajo impossible drops it.
    expect(applyMatrizParams(ok, { mcols: 'linea' }).has('bajo')).toBe(false);
  });
  test('vendedor and ruta round-trip and clear', () => {
    const out = applyMatrizParams(sp(''), { vendedor: '7', ruta: '2' });
    expect(out.get('vendedor')).toBe('7');
    expect(out.get('ruta')).toBe('2');
    const cleared = applyMatrizParams(out, { vendedor: null, ruta: null });
    expect(cleared.has('vendedor')).toBe(false);
    expect(cleared.has('ruta')).toBe(false);
  });
});
