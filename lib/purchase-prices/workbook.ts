import * as XLSX from 'xlsx';
import type { PriceRow, PriceTable } from './build';

const SIN_DATOS = 'Sin datos';
const num = (v: number | null) => (v == null ? SIN_DATOS : v);
const FUENTE: Record<string, string> = { actual: 'Actual', legacy: 'Legacy', fijo: 'Fijo' };

interface StockLike { total: number | null; unit: string | null }
function stockCols(r: PriceRow) {
  const st = (r as PriceRow & { stock?: StockLike | null }).stock;
  return { 'Inventario': st?.total == null ? SIN_DATOS : st.total, 'Unidad inventario': st?.unit ?? '' };
}

function preciosRow(r: PriceRow, includeStock: boolean) {
  return {
    'Nombre': r.nombre,
    'Categoría': r.categoria,
    'Unidad': r.unidad,
    'Fuente': r.fuente ? FUENTE[r.fuente] : SIN_DATOS,
    'Último precio (USD)': num(r.lastPriceUsd),
    'Fecha última compra': r.lastDate ?? '',
    'Proveedor': r.lastSupplier ?? '',
    'Documento': r.lastDoc ?? '',
    'Artículo': r.lastArticle ?? '',
    'Promedio 2 meses (USD)': num(r.avgPriceUsd),
    'N° compras en ventana': r.avgCount,
    'Dif. último vs prom. (%)': r.diffPct == null ? SIN_DATOS : Math.round(r.diffPct * 10000) / 100,
    'Último por pieza (USD)': num(r.lastPerPieceUsd),
    'Promedio por pieza (USD)': num(r.avgPerPieceUsd),
    ...(includeStock ? stockCols(r) : {}),
    'Nota': r.nota,
  };
}

const PRECIOS_HEADERS = ['Nombre', 'Categoría', 'Unidad', 'Fuente', 'Último precio (USD)', 'Fecha última compra', 'Proveedor', 'Documento', 'Artículo', 'Promedio 2 meses (USD)', 'N° compras en ventana', 'Dif. último vs prom. (%)', 'Último por pieza (USD)', 'Promedio por pieza (USD)', 'Nota'];

function addSheet(wb: XLSX.WorkBook, name: string, rows: Record<string, unknown>[], headers: string[]) {
  const ws = XLSX.utils.json_to_sheet(rows, { header: headers });
  ws['!cols'] = headers.map(h => ({ wch: Math.max(14, h.length + 2) }));
  XLSX.utils.book_append_sheet(wb, ws, name);
}

export function buildPriceWorkbook(table: PriceTable, opts: { includeCandidatos?: boolean; includeStock?: boolean } = {}): Buffer {
  const wb = XLSX.utils.book_new();
  const headers = opts.includeStock ? [...PRECIOS_HEADERS.slice(0, -1), 'Inventario', 'Unidad inventario', 'Nota'] : PRECIOS_HEADERS;
  addSheet(wb, 'Precios', table.rows.map(r => preciosRow(r, !!opts.includeStock)), headers);
  addSheet(wb, 'Sin compras', table.sinCompras.map(s => ({ Nombre: s.nombre, Motivo: s.motivo })), ['Nombre', 'Motivo']);
  addSheet(
    wb, 'Descartados',
    table.descartados.map(d => ({ Nombre: d.nombre, Fuente: FUENTE[d.source], Documento: d.docNum, Artículo: d.coArt, Fecha: d.fecEmis, Unidad: d.coUni, Cantidad: d.quantity, Motivo: d.reason })),
    ['Nombre', 'Fuente', 'Documento', 'Artículo', 'Fecha', 'Unidad', 'Cantidad', 'Motivo'],
  );
  if (opts.includeCandidatos !== false) addSheet(
    wb, 'Candidatos',
    table.candidatos.map(c => ({ Fuente: FUENTE[c.source], Código: c.coArt, Artículo: c.artDes, 'Última compra': c.lastDate, Líneas: c.lines })),
    ['Fuente', 'Código', 'Artículo', 'Última compra', 'Líneas'],
  );
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
