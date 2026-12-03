import type { MappingRow, Unidad } from './types';

const HEADERS = ['nombre', 'categoria', 'unidad', 'co_art_actual', 'co_art_legacy', 'nota', 'precio_fijo_usd', 'gramos_por_pieza', 'unidades_por_paquete'] as const;
const UNIDADES: readonly string[] = ['KG', 'LTS', 'UNID'];

/** Minimal RFC-4180-ish splitter: quotes, doubled quotes, CRLF. */
function parseRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(v => v.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some(v => v.trim() !== '')) rows.push(row);
  return rows;
}

function parseNumber(raw: string): number | null {
  const t = raw.trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  if (!Number.isFinite(n)) throw new Error(`Número inválido en el mapeo: "${raw}"`);
  return n;
}

const parseCodes = (raw: string) => raw.split(/[;|\s]+/).map(s => s.trim()).filter(Boolean);

/** Reads data/purchase-prices/mapping.csv (Excel-friendly: BOM, `;` or `,` delimiter, decimal comma). */
export function parseMappingCsv(input: string): MappingRow[] {
  const text = input.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0];
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const [head, ...body] = parseRows(text, delimiter);
  const idx = Object.fromEntries(HEADERS.map(h => [h, head.map(x => x.trim().toLowerCase()).indexOf(h)]));
  for (const h of HEADERS) if (idx[h] < 0) throw new Error(`Falta la columna "${h}" en el mapeo`);
  return body.map(cells => {
    const get = (h: (typeof HEADERS)[number]) => (cells[idx[h]] ?? '').trim();
    const unidad = get('unidad').toUpperCase();
    if (!UNIDADES.includes(unidad)) throw new Error(`unidad inválida "${get('unidad')}" en "${get('nombre')}"`);
    const categoria = get('categoria');
    if (categoria !== 'Insumo' && categoria !== 'Empaque') throw new Error(`categoria inválida "${categoria}" en "${get('nombre')}"`);
    return {
      nombre: get('nombre'),
      categoria,
      unidad: unidad as Unidad,
      coArtActual: parseCodes(get('co_art_actual')),
      coArtLegacy: parseCodes(get('co_art_legacy')),
      nota: get('nota'),
      precioFijoUsd: parseNumber(get('precio_fijo_usd')),
      gramosPorPieza: parseNumber(get('gramos_por_pieza')),
      unidadesPorPaquete: parseNumber(get('unidades_por_paquete')),
    };
  });
}

/** Human-readable problems; an empty array means the mapping is usable. Unknown codes are errors, never skipped. */
export function validateMapping(rows: MappingRow[], known: { actual: Set<string>; legacy: Set<string> }): string[] {
  const errors: string[] = [];
  for (const r of rows) {
    for (const c of r.coArtActual) if (!known.actual.has(c.trim())) errors.push(`"${r.nombre}": código actual desconocido ${c}`);
    for (const c of r.coArtLegacy) if (!known.legacy.has(c.trim())) errors.push(`"${r.nombre}": código legacy desconocido ${c}`);
    const empty = r.coArtActual.length + r.coArtLegacy.length === 0;
    if (empty && r.precioFijoUsd == null && !/SIN COMPRAS/i.test(r.nota)) {
      errors.push(`"${r.nombre}": sin artículos, sin precio fijo y sin nota "SIN COMPRAS"`);
    }
  }
  return errors;
}

export function serializeMappingCsv(rows: (MappingRow & { revisar?: string; candidatos?: string })[]): string {
  const q = (v: string | number | null) => {
    const s = v == null ? '' : String(v);
    return /[";\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const extra = rows.some(r => r.revisar !== undefined);
  const head = [...HEADERS, ...(extra ? ['revisar', 'candidatos'] : [])].join(';');
  const lines = rows.map(r => [
    r.nombre, r.categoria, r.unidad, r.coArtActual.join('|'), r.coArtLegacy.join('|'), r.nota,
    r.precioFijoUsd, r.gramosPorPieza, r.unidadesPorPaquete, ...(extra ? [r.revisar ?? '', r.candidatos ?? ''] : []),
  ].map(q).join(';'));
  return `﻿${[head, ...lines].join('\r\n')}\r\n`;
}
