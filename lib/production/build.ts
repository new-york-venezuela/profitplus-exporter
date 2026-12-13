import { addDays } from '@/lib/seguimiento/iso-date';
import { suggest } from './forecast';
import { customerContext, typicalErrors } from './insights';
import type { Customer, IsoDate, NewPlan, SaleDay } from './types';

export function buildPlan(input: {
  bakeDate: IsoDate; deliveryDates: IsoDate[]; skus: { code: string; name: string }[]; today: IsoDate;
  dataFrom: IsoDate; dataTo: IsoDate; sales: SaleDay[]; returns: SaleDay[]; customers: Customer[];
}): NewPlan {
  const { bakeDate, deliveryDates, skus, customers, dataFrom } = input;
  const yesterday = addDays(input.today, -1);
  const through = input.dataTo < yesterday ? input.dataTo : yesterday;
  const sales = input.sales.filter(s => s.date <= through);
  const skuCodes = skus.map(s => s.code);
  const forecast = { customers, sales, skus: skuCodes, deliveryDates, through, dataFrom };

  const lines = suggest(forecast);
  const queued = [...new Set(lines.filter(l => l.lineType === 'regular').map(l => l.customerCode))];
  const context = customerContext({ customers, sales, returns: input.returns, skus: skuCodes, codes: queued, through });
  const byCode = new Map(customers.map(c => [c.code, c]));
  const chains = new Map(customers.flatMap(c => (c.consignmentRoot && !c.inactive ? [[c.consignmentRoot.code, c.consignmentRoot] as const] : [])));

  return {
    bakeDate, deliveryDates, skus, dataThrough: through, lines, chains: [...chains.values()],
    errors: typicalErrors(forecast),
    customers: queued.map(code => ({
      code, name: byCode.get(code)!.name, sellerName: byCode.get(code)!.sellerName, context: context.get(code)!,
    })),
  };
}
