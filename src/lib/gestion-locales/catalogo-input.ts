import { CATALOGOS, catalogoLimite, type CatalogoNombre } from './catalogo-contract';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_REVISION = 2_147_483_646;
const MAX_MOTIVO = 500;

export type GuardadoCatalogo = {
  catalogo: CatalogoNombre;
  valor: string;
  motivo: string;
  id: string | null;
  revision: number | null;
  tipo: string | null;
  cambiarTipo: boolean;
};

export type EntradaConRevision = { id: string; revision: number };
export type DisponibilidadCatalogo = EntradaConRevision & { activo: boolean };

function esRevision(revision: unknown): revision is number {
  return typeof revision === 'number' && Number.isInteger(revision) && revision >= 1 && revision <= MAX_REVISION;
}

export function validarDisponibilidad(campos: Record<string, unknown>): DisponibilidadCatalogo | null {
  const { id, revision, activo } = campos;
  if (Object.keys(campos).some((campo) => !['operacion', 'id', 'revision', 'activo'].includes(campo))
    || !esUuid(id) || !esRevision(revision) || typeof activo !== 'boolean') return null;
  return { id: id.toLowerCase(), revision, activo };
}

export function validarEliminacion(campos: Record<string, unknown>): EntradaConRevision | null {
  const { id, revision } = campos;
  if (Object.keys(campos).some((campo) => campo !== 'id' && campo !== 'revision')
    || !esUuid(id) || !esRevision(revision)) return null;
  return { id: id.toLowerCase(), revision };
}

function esUuid(valor: unknown): valor is string {
  return typeof valor === 'string' && UUID.test(valor);
}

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

export function validarGuardadoCatalogo(campos: Record<string, unknown>, editar: boolean):
  { datos: GuardadoCatalogo } | { error: string } {
  const permitidos = ['operacion', 'catalogo', 'valor', 'motivo', 'perteneceA', ...(editar ? ['id', 'revision'] : [])];
  if (Object.keys(campos).some((campo) => !permitidos.includes(campo))) {
    return { error: 'Revisa los campos enviados para guardar la entrada.' };
  }

  const catalogo = validarCatalogoNombre(campos.catalogo);
  if (!catalogo) return { error: 'Selecciona un catálogo válido.' };
  const valor = validarValorCatalogo(catalogo, campos.valor);
  if (!valor || /\p{Cc}/u.test(valor)) {
    return { error: `Ingresa un valor de hasta ${catalogoLimite(catalogo)} caracteres.` };
  }
  const motivo = motivoDeCatalogo(campos.motivo, editar ? 'Edición de catálogo' : 'Alta administrativa');
  if ([...motivo].length > MAX_MOTIVO || /\p{Cc}/u.test(motivo.replace(/[\n\r\t]/gu, ''))) {
    return { error: `Ingresa un motivo de hasta ${MAX_MOTIVO} caracteres.` };
  }

  let id: string | null = null;
  let revision: number | null = null;
  if (editar) {
    const revisionActual = campos.revision;
    if (!esUuid(campos.id) || !esRevision(revisionActual)) {
      return { error: 'Revisa la entrada y su revisión antes de editar.' };
    }
    id = campos.id.toLowerCase();
    revision = revisionActual;
  }

  const cambiarTipo = Object.hasOwn(campos, 'perteneceA');
  const tipo = campos.perteneceA;
  if (cambiarTipo && (catalogo !== 'producto_merma' || (tipo !== null && !esUuid(tipo)))) {
    return { error: 'Selecciona un tipo de merma válido para el producto.' };
  }

  return { datos: { catalogo, valor, motivo, id, revision, tipo: esUuid(tipo) ? tipo.toLowerCase() : null, cambiarTipo } };
}

// Los eventos conservan una descripción aunque el administrador no ingrese texto.
function motivoDeCatalogo(valor: unknown, descripcion: string) {
  return (typeof valor === 'string' ? valor.trim() : '') || descripcion;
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
  const destinoCrudo = campos.destino;
  // undefined marca un destino presente pero inválido, que no es lo mismo que
  // no mandar destino: lo primero se rechaza, lo segundo es un descarte suelto.
  const destino = destinoCrudo === undefined || destinoCrudo === null
    ? null
    : (typeof destinoCrudo === 'string' && UUID.test(destinoCrudo) ? destinoCrudo : undefined);

  if (!id || !estado || destino === undefined) return null;
  // Fusionar implica descartar: aprobar con destino es contradictorio.
  if (destino !== null && estado !== 'descartado') return null;
  const descripcion = estado === 'aprobado' ? 'Aprobación de catálogo' : destino ? 'Fusión de catálogo' : 'Descarte de catálogo';
  return { id, estado, destino, motivo: motivoDeCatalogo(campos.motivo, descripcion) };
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
  const motivo = motivoDeCatalogo(campos.motivo, 'Asignación de tipo de merma');
  if (!id || tipo === undefined) return null;
  return { id, tipo, motivo };
}
