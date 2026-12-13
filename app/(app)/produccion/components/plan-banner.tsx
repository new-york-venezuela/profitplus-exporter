import { localIsoDate } from '@/lib/local-date';
import { staleDays } from '@/lib/production/view';
import type { Plan } from '@/lib/production/types';
import { shortDay } from './shared';

export function PlanBanner({ plan, today = localIsoDate() }: { plan: Plan; today?: string }) {
  const stale = plan.status === 'draft' && staleDays(plan.dataThrough, today) > 1;
  return (
    <div className="flex flex-col gap-1 text-sm text-gray-600">
      <p>
        Horneado {shortDay(plan.bakeDate)} ({plan.bakeDate}) · entrega {plan.deliveryDates.map(shortDay).join(' y ')} · Datos hasta {plan.dataThrough}
      </p>
      {stale && (
        <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">
          Los datos de ventas están atrasados: la sugerencia no incluye los últimos días.
        </p>
      )}
      <p className="text-xs">Las ventas no reflejan la demanda no atendida (producto agotado).</p>
    </div>
  );
}
