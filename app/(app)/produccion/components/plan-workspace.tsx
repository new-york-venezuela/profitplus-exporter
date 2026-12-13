'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Plan } from '@/lib/production/types';
import type { Patch } from '@/lib/production/validators';
import { NoticesView } from './notices-view';
import { PlanBanner } from './plan-banner';
import { ReviewView } from './review-view';
import { TotalsView } from './totals-view';

const TABS = { review: '1. Revisar clientes', totals: '2. Totales', notices: 'Avisos' } as const;
type Tab = keyof typeof TABS;

export function PlanWorkspace({ planId, onBack }: { planId: number; onBack: () => void }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [tab, setTab] = useState<Tab>('review');
  const [error, setError] = useState<string | null>(null);
  // Saves run one at a time so an older response never overwrites a newer plan.
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    fetch(`/api/production/plans/${planId}`).then(async res => {
      const data = await res.json();
      if (!res.ok) { setError(data.error); return; }
      setPlan(data);
      if (data.status === 'approved') setTab('totals');
    }).catch(() => setError('Error de red'));
  }, [planId]);

  const patch = useCallback((p: Patch): Promise<boolean> => {
    const run = async () => {
      try {
        const res = await fetch(`/api/production/plans/${planId}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p),
        });
        const data = await res.json();
        if (!res.ok) { setError(data.error); return false; }
        setPlan(data);
        setError(null);
        return true;
      } catch {
        setError('Error de red: el cambio no se guardó');
        return false;
      }
    };
    const next = queue.current.then(run);
    queue.current = next;
    return next;
  }, [planId]);

  return (
    <div className="flex flex-col gap-4">
      <button type="button" className="self-start text-sm text-blue-700 underline" onClick={onBack}>← Planes</button>
      {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {plan && (
        <>
          <PlanBanner plan={plan} />
          <div className="flex flex-wrap gap-2">
            {(Object.keys(TABS) as Tab[]).map(t => (
              <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}
                className={`min-h-11 rounded-md border px-4 text-sm ${tab === t ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-300 bg-white text-gray-900'}`}>
                {TABS[t]}{t === 'notices' ? ` (${plan.flags.length})` : ''}
              </button>
            ))}
          </div>
          {tab === 'review' && <ReviewView plan={plan} patch={patch} />}
          {tab === 'totals' && <TotalsView plan={plan} patch={patch} />}
          {tab === 'notices' && <NoticesView plan={plan} />}
        </>
      )}
      {!plan && !error && <p role="status" className="text-sm text-gray-600">Cargando…</p>}
    </div>
  );
}
