'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Plan } from '@/lib/production/types';
import type { Patch } from '@/lib/production/validators';
import { NoticesView } from './notices-view';
import { PlanBanner } from './plan-banner';
import { OpportunitiesView } from './opportunities-view';
import { QuantitiesView } from './quantities-view';
import { orderLabel } from './setup-form';

const TABS = { quantities: '1. Cantidades', opportunities: '2. Oportunidades', notices: 'Avisos' } as const;
type Tab = keyof typeof TABS;

export function PlanWorkspace({ planId, isAdmin, onBack }: { planId: number; isAdmin: boolean; onBack: () => void }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [tab, setTab] = useState<Tab>('quantities');
  const [error, setError] = useState<string | null>(null);
  // Saves run one at a time so an older response never overwrites a newer plan.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  // Quantities that never reached the server. Kept until the planner acknowledges, so a later success cannot hide them.
  const unsaved = useRef(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const deleting = useRef(false);

  useEffect(() => {
    fetch(`/api/production/plans/${planId}`).then(async res => {
      const data = await res.json();
      if (!res.ok) { setError(data.error); return; }
      setPlan(data);
    }).catch(() => setError('Error de red'));
  }, [planId]);

  const patch = useCallback((p: Patch): Promise<boolean> => {
    const run = async () => {
      if (unsaved.current && p.action === 'approve') return false;
      const failed = (message: string) => {
        if (p.action === 'quantity') {
          unsaved.current = true;
          setSaveError(message);
        } else setError(message);
        return false;
      };
      try {
        const res = await fetch(`/api/production/plans/${planId}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p),
        });
        const data = await res.json();
        if (!res.ok) return failed(data.error);
        setPlan(data);
        setError(null);
        return true;
      } catch {
        return failed('Error de red: el cambio no se guardó');
      }
    };
    const next = queue.current.then(run);
    queue.current = next;
    return next;
  }, [planId]);

  function acknowledge() {
    unsaved.current = false;
    setSaveError(null);
  }

  async function remove() {
    if (deleting.current) return;
    deleting.current = true;
    try {
      const res = await fetch(`/api/production/plans/${planId}`, { method: 'DELETE' });
      if (res.ok) onBack();
      else setError((await res.json()).error);
    } catch {
      setError('Error de red');
    } finally {
      deleting.current = false;
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <button type="button" className="self-start text-sm text-blue-700 underline print:hidden" onClick={onBack}>← Planes</button>
      {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {saveError && (
        <p role="alert" className="flex flex-wrap items-center gap-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          <span>Una cantidad no se guardó ({saveError}). Vuelve a escribirla antes de continuar.</span>
          <button type="button" className="underline" onClick={acknowledge}>Entendido</button>
        </p>
      )}
      {plan && (
        <>
          <div className="print:hidden"><PlanBanner plan={plan} /></div>
          <div className="flex flex-wrap gap-2 print:hidden">
            {(Object.keys(TABS) as Tab[]).map(t => (
              <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}
                className={`min-h-11 rounded-md border px-4 text-sm ${tab === t ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-300 bg-white text-gray-900'}`}>
                {TABS[t]}{t === 'notices' ? ` (${plan.flags.length})` : ''}
              </button>
            ))}
          </div>
          {tab === 'quantities' && <QuantitiesView plan={plan} patch={patch} />}
          {tab === 'opportunities' && <OpportunitiesView plan={plan} patch={patch} />}
          {tab === 'notices' && <NoticesView plan={plan} />}
          {(isAdmin || (plan.status === 'draft' && plan.orderNumber === null)) && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              {confirming ? (
                <>
                  <span className="text-gray-800">
                    {plan.orderNumber === null
                      ? '¿Eliminar este borrador? Se pierden las cantidades y las marcas.'
                      : `¿Eliminar la orden ${orderLabel(plan.orderNumber)}? Se pierden las cantidades y las marcas, y el número no se volverá a usar.`}
                  </span>
                  <button type="button" className="rounded-md bg-red-700 px-4 py-2 font-semibold text-white" onClick={remove}>Sí, eliminar</button>
                  <button type="button" className="underline" onClick={() => setConfirming(false)}>Cancelar</button>
                </>
              ) : (
                <button type="button" className="text-red-700 underline" onClick={() => setConfirming(true)}>
                  {plan.orderNumber === null ? 'Eliminar borrador' : 'Eliminar orden'}
                </button>
              )}
            </div>
          )}
        </>
      )}
      {!plan && !error && <p role="status" className="text-sm text-gray-600">Cargando…</p>}
    </div>
  );
}
