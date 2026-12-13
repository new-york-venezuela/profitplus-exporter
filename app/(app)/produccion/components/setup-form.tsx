'use client';

import { useEffect, useState } from 'react';
import { defaultDeliveryDates } from '@/lib/production/calendar';
import type { PlanSummary } from '@/lib/production/repo';

interface Options {
  skus: { code: string; name: string }[]; savedSkus: string[]; bakeDate: string; deliveryDates: string[]; plans: PlanSummary[];
}

export const orderLabel = (n: number): string => `OP-${String(n).padStart(4, '0')}`;

export function SetupForm({ onOpen }: { onOpen: (id: number) => void }) {
  const [options, setOptions] = useState<Options | null>(null);
  const [bakeDate, setBakeDate] = useState('');
  const [dates, setDates] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existing, setExisting] = useState<number | null>(null);

  useEffect(() => {
    fetch('/api/production/options').then(async res => {
      const data = await res.json();
      if (!res.ok) { setError(data.error); return; }
      setOptions(data);
      setBakeDate(data.bakeDate);
      setDates(data.deliveryDates);
      setSelected(new Set(data.savedSkus));
    }).catch(() => setError('Error de red'));
  }, []);

  async function generate() {
    if (!options) return;
    setBusy(true);
    setError(null);
    setExisting(null);
    try {
      const res = await fetch('/api/production/plans', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bakeDate, deliveryDates: dates.filter(Boolean), skus: options.skus.filter(s => selected.has(s.code)) }),
      });
      const data = await res.json();
      if (res.ok) onOpen(data.id);
      else {
        setError(data.error);
        setExisting(data.planId ?? null);
      }
    } catch {
      setError('Error de red');
    } finally {
      setBusy(false);
    }
  }

  function changeBakeDate(value: string) {
    setBakeDate(value);
    setError(null);
    setExisting(null);
    try { setDates(defaultDeliveryDates(value)); } catch { /* half-typed date: keep the current deliveries */ }
  }

  const toggle = (code: string) => setSelected(prev => {
    const next = new Set(prev);
    if (!next.delete(code)) next.add(code);
    return next;
  });

  if (!options) return <p role="status" className="text-sm text-gray-600">{error ?? 'Cargando…'}</p>;
  const visible = options.skus.filter(s => s.name.toLowerCase().includes(query.trim().toLowerCase()));
  const field = 'mt-1 block rounded-md border border-gray-400 px-3 py-2 text-sm';

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-lg border border-gray-200 bg-white p-4 flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-sm text-gray-700">
            Fecha de horneado
            <input type="date" className={field} value={bakeDate} onChange={e => changeBakeDate(e.target.value)} />
          </label>
          {dates.map((d, i) => (
            <div key={i} className="flex items-end gap-1">
              <label className="text-sm text-gray-700">
                Entrega {i + 1}
                <input type="date" className={field} value={d}
                  onChange={e => setDates(prev => prev.map((x, j) => (j === i ? e.target.value : x)))} />
              </label>
              <button type="button" aria-label={`Quitar entrega ${i + 1}`} className="min-h-10 px-2 text-gray-600"
                onClick={() => setDates(prev => prev.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
          <button type="button" className="text-sm text-blue-700 underline min-h-11" onClick={() => setDates(prev => [...prev, ''])}>Añadir entrega</button>
        </div>

        <fieldset>
          <legend className="text-sm font-semibold text-gray-900">SKUs a hornear ({selected.size})</legend>
          <label className="text-sm text-gray-700">
            Buscar SKU
            <input type="search" className={field} value={query} onChange={e => setQuery(e.target.value)} />
          </label>
          <div className="mt-2 grid max-h-72 gap-1 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
            {visible.map(s => (
              <label key={s.code} className="flex items-center gap-2 py-1 text-sm text-gray-800">
                <input type="checkbox" checked={selected.has(s.code)} onChange={() => toggle(s.code)} />
                {s.name}
              </label>
            ))}
          </div>
        </fieldset>

        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {existing !== null && (
          <p className="text-sm text-gray-700">
            Para rehacerlo, ábrelo y elimina el borrador.{' '}
            <button type="button" className="text-blue-700 underline" onClick={() => onOpen(existing)}>Abrir plan existente</button>
          </p>
        )}
        <button type="button" onClick={generate} disabled={busy || selected.size === 0}
          className="self-start rounded-md bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
          {busy ? 'Generando…' : 'Generar sugerencia'}
        </button>
      </section>

      {options.plans.length > 0 && (
        <section className="rounded-lg border border-gray-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-gray-900">Planes anteriores</h2>
          <ul className="mt-2 flex flex-col gap-1">
            {options.plans.map(p => (
              <li key={p.id}>
                <button type="button" className="text-sm text-blue-700 underline py-1" onClick={() => onOpen(p.id)}>
                  Horneado {p.bakeDate} · {p.status === 'approved' && p.orderNumber ? orderLabel(p.orderNumber) : 'Borrador'} · {p.totalUnits} unidades
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
