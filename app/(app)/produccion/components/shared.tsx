'use client';

import { useRef, useState } from 'react';
import type { Plan } from '@/lib/production/types';
import type { Patch } from '@/lib/production/validators';

export interface ViewProps { plan: Plan; patch: (p: Patch) => Promise<boolean> }

const DAY = new Intl.DateTimeFormat('es-VE', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
/** 'mar 15' */
export const shortDay = (d: string): string => DAY.format(new Date(`${d}T00:00:00Z`)).replace(/[.,]/g, '');

export const card = 'rounded-lg border border-gray-200 bg-white';
export const primaryButton = 'rounded-md bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50';
export const secondaryButton = 'rounded-md border border-gray-500 bg-white px-4 py-2.5 text-sm text-gray-900';
export const table = 'w-full text-sm tabular-nums';
export const th = 'border-b border-gray-200 bg-gray-50 px-3 py-2 text-right text-xs font-semibold text-gray-600 first:text-left';
export const td = 'border-b border-gray-200 px-3 py-2 text-right first:text-left';

/** Ignores repeat clicks while the first one is still being saved. Only the clicked action is held back. */
export function useSingleFlight() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, run };
}

/** Saves on blur. Blank means 0; anything that is not a whole number of 0 or more is discarded. */
export function QuantityInput({ label, value, suggested, onSave }: {
  label: string; value: number; suggested: number; onSave: (n: number) => Promise<boolean>;
}) {
  const [text, setText] = useState(String(value));
  // Re-sync when the saved value changes underneath the field (adjusting state during render, not in an effect).
  const [saved, setSaved] = useState(value);
  if (saved !== value) {
    setSaved(value);
    setText(String(value));
  }

  async function commit() {
    const raw = text.trim();
    const next = raw === '' ? 0 : Number(raw);
    if (!Number.isInteger(next) || next < 0) { setText(String(value)); return; }
    setText(String(next));
    if (next !== value && !(await onSave(next))) setText(String(value));
  }

  return (
    <input
      inputMode="numeric" aria-label={label} title={`Sugerido: ${suggested}`} value={text}
      onChange={e => setText(e.target.value)} onBlur={commit}
      className={`w-20 min-h-10 rounded-md px-2 py-1 text-right ${value !== suggested ? 'border-2 border-amber-700 bg-amber-50' : 'border border-gray-400'}`}
    />
  );
}
