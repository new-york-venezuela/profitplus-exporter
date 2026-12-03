import { describe, expect, test } from 'bun:test';
import { parseMappingCsv, validateMapping } from '../mapping';

const HEADER = 'nombre;categoria;unidad;co_art_actual;co_art_legacy;nota;precio_fijo_usd;gramos_por_pieza;unidades_por_paquete';

describe('parseMappingCsv', () => {
  test('BOM, semicolon delimiter, decimal comma and multi-code cells', () => {
    const csv = `﻿${HEADER}\r\nHarina Extra;Insumo;KG;0000170|0000153;0123;;0,5;;\r\nAgua;Insumo;KG;;;Fijo;0,5;;\r\n`;
    const rows = parseMappingCsv(csv);
    expect(rows[0]).toMatchObject({ nombre: 'Harina Extra', categoria: 'Insumo', unidad: 'KG', coArtActual: ['0000170', '0000153'], coArtLegacy: ['0123'], precioFijoUsd: 0.5 });
    expect(rows[1]).toMatchObject({ nombre: 'Agua', coArtActual: [], precioFijoUsd: 0.5, nota: 'Fijo' });
  });
  test('comma delimiter with quoted cells', () => {
    const csv = `${HEADER.replaceAll(';', ',')}\n"Bolsa, grande",Empaque,UNID,0000094,,,,,500\n`;
    const [r] = parseMappingCsv(csv);
    expect(r).toMatchObject({ nombre: 'Bolsa, grande', categoria: 'Empaque', unidad: 'UNID', unidadesPorPaquete: 500, gramosPorPieza: null });
  });
  test('rejects an unknown unidad', () => {
    expect(() => parseMappingCsv(`${HEADER}\nX;Insumo;SACOS;1;;;;;\n`)).toThrow(/unidad/);
  });
});

describe('validateMapping', () => {
  const known = { actual: new Set(['0000084']), legacy: new Set(['0123']) };
  const base = { nombre: 'X', categoria: 'Insumo' as const, unidad: 'KG' as const, coArtActual: [], coArtLegacy: [], nota: '', precioFijoUsd: null, gramosPorPieza: null, unidadesPorPaquete: null };
  test('unknown codes are errors', () => {
    const errs = validateMapping([{ ...base, coArtActual: ['0000084', '999'], coArtLegacy: ['0123'] }], known);
    expect(errs).toHaveLength(1);
    expect(errs[0]).toContain('999');
  });
  test('code comparison ignores case and padding, like the builder', () => {
    expect(validateMapping([{ ...base, coArtActual: [' 0000084 '] }], { actual: new Set(['0000084']), legacy: new Set() })).toHaveLength(0);
    expect(validateMapping([{ ...base, coArtLegacy: ['ab1'] }], { actual: new Set(), legacy: new Set(['AB1']) })).toHaveLength(0);
  });
  test('a code Excel stripped zeros from gets a hint', () => {
    const errs = validateMapping([{ ...base, coArtActual: ['84'] }], known);
    expect(errs).toHaveLength(1);
    expect(errs[0]).toContain('0000084');
  });
  test('row with no codes, no fixed price and no SIN COMPRAS note is an error', () => {
    expect(validateMapping([base], known)).toHaveLength(1);
    expect(validateMapping([{ ...base, nota: 'SIN COMPRAS' }], known)).toHaveLength(0);
    expect(validateMapping([{ ...base, precioFijoUsd: 0.5 }], known)).toHaveLength(0);
  });
});
