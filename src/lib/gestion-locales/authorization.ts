import type { SessionUser } from '@/lib/auth';
import { localesEntranARegistros } from '@/lib/area-navigation';

const aliases = [
  ['pv', 'pv'],
  ['pt', 'pt'],
  ['lareina', 'la-reina'],
  ['bilbao', 'bilbao'],
  ['produccion', 'produccion'],
] as const;

type RecordsBranch = (typeof aliases)[number][1];
const branchAliases = new Map<string, RecordsBranch>(aliases);
type RecordsActor =
  | { username: string; role: 'admin' }
  | { username: string; role: 'local'; branch: RecordsBranch };

type BranchResult =
  | { ok: true; branch: RecordsBranch | null }
  | { ok: false; reason: 'invalid-branch' | 'outside-scope' };

export function normalizeBranch(value: unknown): RecordsBranch | undefined {
  if (typeof value !== 'string') return undefined;
  const alias = value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[\s-]+/g, '');
  return branchAliases.get(alias);
}

/** Deriva el alcance a partir de un usuario autenticado en el servidor. */
export function getRecordsActor(user: SessionUser): RecordsActor | null {
  if (typeof user.username !== 'string' || !user.username.trim()) return null;
  if (user.role === 'admin') return { username: user.username, role: 'admin' };
  if (user.role !== 'local') return null;

  const branch = normalizeBranch(user.sucursal);
  return branch ? { username: user.username, role: 'local', branch } : null;
}

/**
 * Igual que `getRecordsActor`, pero para las APIs del área de registros, que
 * están detrás del candado temporal: mientras `localesEntranARegistros()` sea
 * falso, solo admin pasa. Va aparte y no dentro de `getRecordsActor`
 * porque ese también resuelve el alcance del análisis (/ventas, merma,
 * Producción), que los locales sí pueden seguir consultando.
 */
export function getRecordsAreaActor(user: SessionUser): RecordsActor | null {
  const actor = getRecordsActor(user);
  if (!actor) return null;
  return actor.role === 'admin' || localesEntranARegistros() ? actor : null;
}

/** Un alcance nulo permite listar todas las sucursales. Una escritura exige una sucursal concreta. */
export function resolveRecordsBranch(actor: RecordsActor, requested: unknown): BranchResult {
  if (requested === undefined) {
    return { ok: true, branch: actor.role === 'local' ? actor.branch : null };
  }
  const branch = normalizeBranch(requested);
  if (!branch) return { ok: false, reason: 'invalid-branch' };
  if (actor.role === 'local' && branch !== actor.branch) return { ok: false, reason: 'outside-scope' };
  return { ok: true, branch };
}

/** Claims propios del módulo. El emisor de tokens añade firma, emisor y expiración. */
export function recordsClaims(actor: RecordsActor) {
  return {
    role: 'authenticated',
    finanza_oca: {
      purpose: 'gestion-locales',
      actor: actor.username,
      scope: actor.role,
      ...(actor.role === 'local' ? { branch: actor.branch } : {}),
    },
  } as const;
}
