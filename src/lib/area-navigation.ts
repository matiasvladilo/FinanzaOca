import type { SessionUser } from '@/lib/auth';

export const AREAS_PATH = '/areas';
export const RECORDS_PATH = '/registros';

/**
 * Candado temporal de Gestión de Locales.
 *
 * Mientras el área no tenga conexión a producción (las tablas
 * `gestion_locales%` todavía no existen ahí y la capa de datos solo habla con
 * el relay de staging), las sucursales no deben encontrarse con pantallas que
 * no pueden usar. Solo admin entra.
 *
 * Para devolverles el acceso: `NEXT_PUBLIC_GESTION_LOCALES_ABIERTO=1` y un
 * deploy. Es una variable y no una constante tipeada a mano para poder
 * destrabarlo sin tocar código, y lleva el prefijo NEXT_PUBLIC_ porque la
 * misma respuesta la necesitan el servidor (middleware, APIs) y el navegador
 * (el sidebar decide si dibuja el selector de área): si cada lado contestara
 * distinto, la interfaz ofrecería una sección que el servidor rechaza.
 *
 * De acá cuelgan la navegación (`canChooseArea`) y las APIs del área
 * (`getRecordsAreaActor` en gestion-locales/authorization.ts, que lo importa).
 *
 * NO afecta al análisis: /ventas y el resto de lo que los locales ya usaban
 * siguen resolviendo permisos por `getRecordsActor`, sin pasar por acá.
 */
export function localesEntranARegistros(): boolean {
  return process.env.NEXT_PUBLIC_GESTION_LOCALES_ABIERTO === '1';
}

export function canChooseArea(user: Pick<SessionUser, 'role' | 'sucursal'> | null): boolean {
  if (user?.role === 'admin') return true;
  if (!localesEntranARegistros()) return false;
  return user?.role === 'local' && Boolean(user.sucursal?.trim());
}

export function financePath(role: SessionUser['role']): '/' | '/ventas' | '/produccion' {
  if (role === 'local') return '/ventas';
  if (role === 'produccion') return '/produccion';
  return '/';
}

export function isRecordsPath(pathname: string): boolean {
  return pathname === RECORDS_PATH || pathname.startsWith(RECORDS_PATH + '/');
}
