import { NextRequest, NextResponse } from 'next/server';
import { requireDwhAccess } from '@/lib/dwh/access';
import { getDwhPool } from '@/lib/db/dwh-mssql';
import { fetchDwhPriceInputs } from '@/lib/purchase-prices/dwh-reader';
import { buildDwhPriceResponse } from '@/lib/purchase-prices/dwh-view';
import { buildPriceWorkbook } from '@/lib/purchase-prices/workbook';
import { captureException } from '@/lib/analytics/posthog';

export const dynamic = 'force-dynamic';

// Purchase prices of the managed raw-material / packaging list, current ERP only. Reads the DWH
// (fact.Fact_PurchasePrice, filled by dwh.Load_Fact_PurchasePrice), never the ERP.
export async function GET(request: NextRequest) {
  const auth = await requireDwhAccess(request);
  if (!auth.ok) return auth.response;
  try {
    const data = buildDwhPriceResponse(await fetchDwhPriceInputs(await getDwhPool()));
    if (request.nextUrl.searchParams.get('format') === 'xlsx') {
      const today = new Date().toISOString().slice(0, 10);
      const workbook = buildPriceWorkbook({
        rows: data.rows,
        sinCompras: data.rows.filter(r => r.estado === 'sin_compras').map(r => ({ nombre: r.nombre, motivo: r.motivo ?? 'Sin compras registradas' })),
        descartados: data.descartados,
        candidatos: [],
      }, { includeCandidatos: false, includeStock: true });
      return new NextResponse(new Uint8Array(workbook), {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="precios-insumos-${today}.xlsx"`,
        },
      });
    }
    return NextResponse.json(data);
  } catch (error) {
    console.error('Precios de insumos error:', error);
    captureException(error, auth.session.sub);
    return NextResponse.json({ error: 'Error al cargar precios de insumos' }, { status: 500 });
  }
}
