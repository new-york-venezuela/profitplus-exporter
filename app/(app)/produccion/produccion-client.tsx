'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { PlanWorkspace } from './components/plan-workspace';
import { SetupForm } from './components/setup-form';

export function ProduccionClient({ isAdmin }: { isAdmin: boolean }) {
  const router = useRouter();
  const planId = Number(useSearchParams().get('plan')) || null;

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 flex flex-col gap-4">
      <h1 className="text-2xl font-bold text-gray-900 print:hidden">Plan de producción</h1>
      {planId === null
        ? <SetupForm onOpen={id => router.push(`/produccion?plan=${id}`)} />
        : <PlanWorkspace key={planId} planId={planId} isAdmin={isAdmin} onBack={() => router.push('/produccion')} />}
    </div>
  );
}
