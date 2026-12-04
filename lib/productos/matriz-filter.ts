/** Matriz-only request filter (the shared item/tienda/categoría filters live in item-filter.ts and tienda-filter.ts). */
export interface MatrizFilter {
  /** SalesRepKey of the customer's CURRENT seller. */
  vendedor: number | null;
}

export function parseMatrizFilter(sp: URLSearchParams): MatrizFilter {
  const raw = (sp.get('vendedor') ?? '').trim();
  if (!/^\d+$/.test(raw)) return { vendedor: null };
  const n = Number(raw);
  // SalesRepKey is an int32 column: out-of-range values would make mssql throw.
  if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) return { vendedor: null };
  return { vendedor: n };
}
