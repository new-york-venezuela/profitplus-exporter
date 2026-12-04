
import type sql from 'mssql';

export function parseCategoria(raw: string | null): string | null {
  const v = raw?.trim();
  return v && v.length <= 60 ? v : null;
}

export async function fetchCategorias(pool: sql.ConnectionPool): Promise<string[]> {
  const result = await pool.request().query(`
    SELECT DISTINCT RTRIM(p.CategoryName) AS Name
    FROM dim.Dim_Product p
    WHERE p.IsCurrent = 1 AND p.CategoryName IS NOT NULL AND LTRIM(RTRIM(p.CategoryName)) <> ''
    ORDER BY Name
  `);
  return result.recordset.map(r => String(r.Name));
}
