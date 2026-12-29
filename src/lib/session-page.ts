import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { canChooseArea, financePath } from '@/lib/area-navigation';
import { verifySession } from '@/lib/session';
import { SESSION_COOKIE } from '@/lib/session-cookies';

export const getPageSession = cache(async () => {
  const cookieStore = await cookies();
  return verifySession(cookieStore.get(SESSION_COOKIE)?.value);
});

export async function requireAreaSession() {
  const user = await getPageSession();
  if (!user) redirect('/login');
  if (!canChooseArea(user)) redirect(financePath(user.role));
  return user;
}
