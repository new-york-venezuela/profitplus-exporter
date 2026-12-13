import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth/get-session';
import { getDb } from '@/lib/db/sqlite';
import { hasProductionAccess } from '@/lib/production/access';
import { ProduccionClient } from './produccion-client';

export default async function ProduccionPage() {
  const session = await getSession();
  if (!session) redirect('/login');
  if (!(await hasProductionAccess(getDb(), session.sub, session.role))) redirect('/inicio');

  return (
    <Suspense>
      <ProduccionClient isAdmin={session.role === 'admin'} />
    </Suspense>
  );
}
