import {redirect} from 'next/navigation';
import {cookies} from 'next/headers';
import {SESSION_COOKIE} from '@/lib/server/demo-sessions';
import {sessionIdentity} from '@/lib/server/session';
import {getDefaultRouteForActor} from '@/lib/permissions';

export default async function FormerManagementEntry() {
  const actor=sessionIdentity((await cookies()).get(SESSION_COOKIE)?.value);
  redirect(actor?getDefaultRouteForActor(actor):'/login');
}
