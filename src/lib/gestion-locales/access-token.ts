import 'server-only';

import { importJWK, SignJWT, type JWK } from 'jose';
import { verifySessionWithExpiry } from '@/lib/session';
import { getRecordsActor, recordsClaims } from './authorization';

const ACCESS_TOKEN_TTL_SECONDS = 60;

/** La clave se importa una vez. Solo se firman tokens para sesiones vigentes con acceso al módulo. */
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

  return async function issueRecordsToken(sessionCookie: string | null | undefined): Promise<string | null> {
    const session = await verifySessionWithExpiry(sessionCookie);
    if (!session) return null;
    const actor = getRecordsActor(session.user);
    if (!actor) return null;

    const issuedAt = Math.floor(Date.now() / 1000);
    const expiresAt = Math.min(issuedAt + ACCESS_TOKEN_TTL_SECONDS, Math.floor(session.expiresAt));
    if (expiresAt <= issuedAt) return null;

    return new SignJWT(recordsClaims(actor))
      .setProtectedHeader({ alg: 'ES256', typ: 'JWT', kid })
      .setIssuer(issuer)
      .setAudience('authenticated')
      .setIssuedAt(issuedAt)
      .setExpirationTime(expiresAt)
      .sign(key);
  };
}
