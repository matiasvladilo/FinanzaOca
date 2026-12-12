import { CATALOGOS, catalogoLimite, type CatalogoNombre } from './catalogo-contract';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validarCatalogoNombre(value: unknown): CatalogoNombre | null {
  return typeof value === 'string' && (CATALOGOS as readonly string[]).includes(value)
    ? value as CatalogoNombre
    : null;
}

/** Normaliza los espacios igual que el índice único de la tabla, para que el
 *  cliente vea exactamente el valor que se va a guardar. */
export function validarValorCatalogo(catalogo: CatalogoNombre, value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const limpio = value.replace(/\s+/gu, ' ').trim();
  if (!limpio || [...limpio].length > catalogoLimite(catalogo)) return null;
  return limpio;
}

export function validarResolucion(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const campos = body as Record<string, unknown>;
  const id = typeof campos.id === 'string' && UUID.test(campos.id) ? campos.id : null;
  // Escrito rama por rama: TypeScript no estrecha unknown a través del || en
  // un ternario, y el tipo literal es lo que consume el store.
  const estado: 'aprobado' | 'descartado' | null = campos.estado === 'aprobado'
    ? 'aprobado'
    : campos.estado === 'descartado' ? 'descartado' : null;
  const motivo = typeof campos.motivo === 'string' ? campos.motivo.trim() : '';
  const destinoCrudo = campos.destino;
  // undefined marca un destino presente pero inválido, que no es lo mismo que
  // no mandar destino: lo primero se rechaza, lo segundo es un descarte suelto.
  const destino = destinoCrudo === undefined || destinoCrudo === null
    ? null
    : (typeof destinoCrudo === 'string' && UUID.test(destinoCrudo) ? destinoCrudo : undefined);

  if (!id || !estado || !motivo || destino === undefined) return null;
  // Fusionar implica descartar: aprobar con destino es contradictorio.
  if (destino !== null && estado !== 'descartado') return null;
  return { id, estado, destino, motivo };
}

/** Asignar el tipo al que pertenece un producto de merma. `tipo` nulo la
 *  limpia, que es distinto de mandar un tipo inválido. */
export function validarAsignacionTipo(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const campos = body as Record<string, unknown>;
  const id = typeof campos.id === 'string' && UUID.test(campos.id) ? campos.id : null;
  const crudo = campos.perteneceA;
  const tipo = crudo === null || crudo === undefined
    ? null
    : (typeof crudo === 'string' && UUID.test(crudo) ? crudo : undefined);
  const motivo = typeof campos.motivo === 'string' ? campos.motivo.trim() : '';
  if (!id || !motivo || tipo === undefined) return null;
  return { id, tipo, motivo };
}
