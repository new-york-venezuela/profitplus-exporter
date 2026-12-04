import { buildCsv } from '@/lib/csv';
import type { ColumnDef } from '@/lib/reports/registry';
import type { MatrizView } from '@/lib/productos/matriz';

const col = (key: string, label: string, i: number): ColumnDef => ({ key, label, defaultVisible: true, defaultOrder: i });

/** The visible table as CSV (UTF-8 BOM through buildCsv). Flags go in a separate "Alertas" column. */
export function matrizToCsv(view: MatrizView): string {
  const columns: ColumnDef[] = [
    col('nivel', 'Nivel', 0), col('fila', 'Fila', 1), col('vendedor', 'Vendedor', 2),
    ...view.cols.map((c, j) => col(`c${j}`, c.label, 3 + j)),
    col('total', 'Total', 3 + view.cols.length), col('alertas', 'Alertas', 4 + view.cols.length),
  ];
  const rows: Record<string, unknown>[] = view.rows.map((r, i) => {
    const row: Record<string, unknown> = {
      nivel: r.level, fila: r.label, vendedor: r.sellers.join(', '), total: view.rowTotals[i],
    };
    const alerts: string[] = [];
    view.cols.forEach((c, j) => {
      const cell = view.cells[i][j];
      row[`c${j}`] = cell.units;
      if (cell.flag) {
        const word = cell.flag === 'bajo' ? '▼ bajo' : '✕ sin compras';
        alerts.push(`${c.label}: ${word} (${cell.units}/${Math.round(cell.expected ?? 0)})`);
      }
    });
    row.alertas = alerts.join('; ');
    return row;
  });
  const totalRow: Record<string, unknown> = { nivel: 'total', fila: 'Total', vendedor: '', total: view.grandTotal, alertas: '' };
  view.cols.forEach((_, j) => { totalRow[`c${j}`] = view.colTotals[j]; });
  return buildCsv(columns, [...rows, totalRow]);
}
