import type { SessionUser } from '@/lib/auth';

export const AREAS_PATH = '/areas';
export const RECORDS_PATH = '/registros';

export function canChooseArea(user: Pick<SessionUser, 'role' | 'sucursal'> | null): boolean {
  return user?.role === 'admin' || (user?.role === 'local' && Boolean(user.sucursal?.trim()));
}

export function financePath(role: SessionUser['role']): '/' | '/ventas' | '/produccion' {
  if (role === 'local') return '/ventas';
  if (role === 'produccion') return '/produccion';
  return '/';
}

export function isRecordsPath(pathname: string): boolean {
  return pathname === RECORDS_PATH || pathname.startsWith(RECORDS_PATH + '/');
}
