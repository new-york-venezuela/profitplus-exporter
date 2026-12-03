import { NextRequest, NextResponse } from 'next/server';
import { requireDwhAccess } from '@/lib/dwh/access';
import { getPool } from '@/lib/db/mssql';
import { loadPriceTable, MappingError } from '@/lib/purchase-prices/load';
import { buildPriceWorkbook } from '@/lib/purchase-prices/workbook';
import { captureException } from '@/lib/analytics/posthog';

// Reads raw ERP purchase tables (current ERP only), so it lives outside app/api/dwh/*; gated on the same
// 'dwh' module as the Analítica page that shows it. Depends on the session: never prerender.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireDwhAccess(request);
  if (!auth.ok) return auth.response;
  try {
    const table = await loadPriceTable({ actual: await getPool() });
    if (request.nextUrl.searchParams.get('format') === 'xlsx') {
      const today = new Date().toISOString().slice(0, 10);
      return new NextResponse(new Uint8Array(buildPriceWorkbook(table)), {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="precios-insumos-${today}.xlsx"`,
        },
      });
    }
    return NextResponse.json(table);
  } catch (error) {
    console.error('Precios de insumos error:', error);
    captureException(error, auth.session.sub);
    const message = error instanceof MappingError ? error.message : 'Error al cargar precios de insumos';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
