import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth/get-session';
import { getDb } from '@/lib/db/sqlite';
import { users } from '@/lib/db/schema';
import { FirmasClient } from './firmas-client';

export default async function CorporateSignaturePage() {
  const session = await getSession();
  if (!session) redirect('/login');

  const user = getDb()
    .select({ email: users.email, name: users.name })
    .from(users)
    .where(eq(users.id, parseInt(session.sub, 10)))
    .get();

  return <FirmasClient initialName={user?.name ?? session.name} initialEmail={user?.email ?? ''} />;
}
