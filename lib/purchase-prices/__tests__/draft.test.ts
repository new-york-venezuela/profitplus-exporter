import { describe, expect, test } from 'bun:test';
import { draftMapping } from '../draft';

const actual = [
  { coArt: 'A1', artDes: 'Ajo', coUni: 'KG' },
  { coArt: 'A2', artDes: 'Acido Sorbico', coUni: 'KG' },
  { coArt: 'A3', artDes: 'Aceite de Girasol', coUni: 'LTS' },
];
const legacy = [{ coArt: 'L1', artDes: 'Acido Sórbico', coUni: 'KG' }];

describe('draftMapping', () => {
  const out = draftMapping(
    [
      { nombre: 'Ajo', categoria: 'Insumo' },
      { nombre: 'AC. SORBICO', categoria: 'Insumo' },
      { nombre: 'Unicornio', categoria: 'Insumo' },
    ],
    actual,
    legacy,
  );
  test('exact normalized name match', () => {
    expect(out[0].revisar).toBe('exacto');
    expect(out[0].row).toMatchObject({ nombre: 'Ajo', coArtActual: ['A1'], unidad: 'KG' });
  });
  test('abbreviated name is aproximado with candidates', () => {
    expect(out[1].revisar).toBe('aproximado');
    expect(out[1].row.coArtActual).toEqual(['A2']);
    expect(out[1].row.coArtLegacy).toEqual(['L1']);
    expect(out[1].candidatos).toContain('A2');
  });
  test('no match is sin_match with empty codes', () => {
    expect(out[2].revisar).toBe('sin_match');
    expect(out[2].row.coArtActual).toEqual([]);
  });
  test('never maps one name to two articles', () => {
    expect(out.every(o => o.row.coArtActual.length <= 1 && o.row.coArtLegacy.length <= 1)).toBe(true);
  });
});
