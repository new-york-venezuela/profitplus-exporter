'use client';

import { useState } from 'react';
import { noticesOf } from '@/lib/production/view';
import type { Plan } from '@/lib/production/types';
import { card, secondaryButton } from './shared';

export function NoticesView({ plan }: { plan: Plan }) {
  const [copied, setCopied] = useState('');
  const notices = noticesOf(plan);
  if (notices.length === 0) {
    return <p className="text-sm text-gray-600">Marca oportunidades mientras revisas clientes y aparecerán aquí, agrupadas por vendedor.</p>;
  }

  async function copy(seller: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(seller);
    } catch {
      setCopied('');
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {notices.map(n => (
        <section key={n.sellerName} className={`${card} p-4`}>
          <h2 className="text-base font-semibold text-gray-900">{n.sellerName}</h2>
          <p className="mt-2 whitespace-pre-line rounded-md bg-gray-50 p-3 text-sm text-gray-800">{n.text}</p>
          <button type="button" className={`${secondaryButton} mt-2`} onClick={() => copy(n.sellerName, n.text)}>
            {copied === n.sellerName ? 'Copiado ✓' : 'Copiar mensaje'}
          </button>
        </section>
      ))}
    </div>
  );
}
