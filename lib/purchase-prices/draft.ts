import type { MappingRow, Unidad } from './types';

interface Article { coArt: string; artDes: string; coUni: string }
export interface DraftEntry { row: MappingRow; revisar: 'exacto' | 'aproximado' | 'sin_match'; candidatos: string }

const STOP = new Set(['de', 'del', 'la', 'el', 'en', 'y']);

function normalize(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();
}
const tokens = (s: string) => normalize(s).split(' ').filter(t => t && !STOP.has(t)).map(t => (t.length > 3 ? t.replace(/s$/, '') : t));
const tokenMatch = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 2 && (a.startsWith(b) || b.startsWith(a)));

function score(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const hits = a.filter(t => b.some(u => tokenMatch(t, u))).length;
  return hits / Math.max(a.length, b.length);
}

function pick(name: string, arts: Article[]): { art: Article | null; exact: boolean; top: string[] } {
  const n = normalize(name);
  const exact = arts.filter(a => normalize(a.artDes) === n);
  if (exact.length === 1) return { art: exact[0], exact: true, top: [] };
  const t = tokens(name);
  const ranked = arts.map(a => ({ a, s: score(t, tokens(a.artDes)) })).filter(x => x.s > 0).sort((x, y) => y.s - x.s);
  const top = ranked.slice(0, 3).map(x => `${x.a.coArt}:${x.a.artDes}`);
  const best = ranked[0];
  return { art: best && best.s >= 0.6 ? best.a : null, exact: false, top };
}

/** Proposes one article per ERP per lista name. Every non-exact result is for the user to review. */
export function draftMapping(
  lista: { nombre: string; categoria: 'Insumo' | 'Empaque' }[],
  actual: Article[],
  legacy: Article[],
): DraftEntry[] {
  return lista.map(({ nombre, categoria }) => {
    const a = pick(nombre, actual);
    const l = pick(nombre, legacy);
    const matched = [a, l].filter(x => x.art);
    const revisar: DraftEntry['revisar'] = !matched.length ? 'sin_match' : matched.every(x => x.exact) ? 'exacto' : 'aproximado';
    const uni = (a.art ?? l.art)?.coUni;
    const unidad: Unidad = uni === 'KG' || uni === 'LTS' ? uni : 'UNID';
    return {
      row: {
        nombre, categoria, unidad,
        coArtActual: a.art ? [a.art.coArt] : [], coArtLegacy: l.art ? [l.art.coArt] : [],
        nota: '', precioFijoUsd: null, gramosPorPieza: null, unidadesPorPaquete: null,
      },
      revisar,
      candidatos: [...a.top.map(c => `actual ${c}`), ...l.top.map(c => `legacy ${c}`)].join(' / '),
    };
  });
}
