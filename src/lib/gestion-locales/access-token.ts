import 'server-only';

import { importJWK, SignJWT, type JWK } from 'jose';
import { verifySessionWithExpiry } from '@/lib/session';
import { getRecordsActor, recordsClaims } from './authorization';

const ACCESS_TOKEN_TTL_SECONDS = 60;
export type RecordsTokenPurpose = 'records' | 'production-analysis' | 'gasto-fijo-lectura';

/**
 * La clave se importa una vez. Se firman tokens para sesiones vigentes con acceso al módulo;
 * la única excepción es el propósito de servicio `gasto-fijo-lectura`.
 */
export async function createRecordsTokenIssuer({ projectRef, signingKey }: {
  projectRef: string;
  signingKey: JWK;
}) {
  if (!/^[a-z]{20}$/.test(projectRef)) throw new Error('Referencia de proyecto Supabase inválida.');
  const { kid, kty, crv, d, alg } = signingKey;
  if (typeof kid !== 'string' || !kid.trim() || kty !== 'EC' || crv !== 'P-256'
      || typeof d !== 'string' || !d || (alg && alg !== 'ES256')) {
    throw new Error('Se requiere una clave privada ES256 con su identificador.');
  }
  const key = await importJWK({ ...signingKey, ext: false }, 'ES256');
  const issuer = `https://${projectRef}.supabase.co/auth/v1`;

  return async function issueRecordsToken(
    sessionCookie: string | null | undefined, purpose: RecordsTokenPurpose = 'records',
  ): Promise<string | null> {
    const issuedAt = Math.floor(Date.now() / 1000);
    // Lectura de informes: no hay sesión (el cron la llama sin cookie). El
    // propósito solo abre SELECT de gastos fijos (RLS) y el relay lo limita a GET.
    if (purpose === 'gasto-fijo-lectura') {
      return new SignJWT({
        role: 'authenticated',
        finanza_oca: { purpose: 'gestion-locales-gasto-fijo-lectura', scope: 'servicio', actor: 'informes' },
      })
        .setProtectedHeader({ alg: 'ES256', typ: 'JWT', kid })
        .setIssuer(issuer).setAudience('authenticated')
        .setIssuedAt(issuedAt).setExpirationTime(issuedAt + ACCESS_TOKEN_TTL_SECONDS)
        .sign(key);
    }
    const session = await verifySessionWithExpiry(sessionCookie);
    if (!session) return null;
    const actor = getRecordsActor(session.user);
    const claims = purpose === 'production-analysis'
      ? (session.user.role === 'produccion' && session.user.username.trim() && {
        role: 'authenticated',
        finanza_oca: { purpose: 'gestion-locales-analisis-produccion', scope: 'produccion', actor: session.user.username },
      })
      : (actor && recordsClaims(actor));
    if (!claims) return null;

    const expiresAt = Math.min(issuedAt + ACCESS_TOKEN_TTL_SECONDS, Math.floor(session.expiresAt));
    if (expiresAt <= issuedAt) return null;

    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'ES256', typ: 'JWT', kid })
      .setIssuer(issuer)
      .setAudience('authenticated')
      .setIssuedAt(issuedAt)
      .setExpirationTime(expiresAt)
      .sign(key);
  };
}
