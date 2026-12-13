import { addDays } from '@/lib/seguimiento/iso-date';
import { forecast, periodDates } from './forecast';
import { opportunitiesOf } from './insights';
import type { Customer, IsoDate, NewPlan, SaleDay } from './types';

export function buildPlan(input: {
  bakeDate: IsoDate; deliveryDates: IsoDate[]; skus: { code: string; name: string }[]; today: IsoDate;
  dataFrom: IsoDate; dataTo: IsoDate; sales: SaleDay[]; returns: SaleDay[]; customers: Customer[];
}): NewPlan {
  const { bakeDate, deliveryDates, skus, customers, dataFrom } = input;
  const yesterday = addDays(input.today, -1);
  const through = input.dataTo < yesterday ? input.dataTo : yesterday;
  const sales = input.sales.filter(s => s.date <= through);
  const codes = skus.map(s => s.code);
  const history = { customers, sales, skus: codes, deliveryDates, through, dataFrom };

  return {
    bakeDate, deliveryDates, skus, dataThrough: through,
    periodDates: periodDates(history),
    items: forecast(history),
    opportunities: opportunitiesOf({ customers, sales, returns: input.returns, skus: codes, through }),
  };
}
