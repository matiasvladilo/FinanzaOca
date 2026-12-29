import { recordsUuid } from './records-api';
import {
  esDestinoGastoFijo, GASTO_FIJO_CATEGORIA_MAX, GASTO_FIJO_MAX_LINEAS, GASTO_FIJO_NOTA_MAX, parsePeriodo,
  type GastoFijoCambios, type GastoFijoCarga, type GastoFijoDestino, type GastoFijoLinea, type GastoFijoPeriodo,
} from './gasto-fijo-contract';

type LineaErrors = Partial<Record<'categoria' | 'monto' | 'nota', string>>;
export type CargaErrors = {
  formulario?: string;
  destino?: string;
  periodo?: string;
  lineas?: Record<number, LineaErrors>;
};

/** Igual que el índice del catálogo: colapsa espacios y recorta. */
export function normalizarCategoria(value: string) {
  return value.replace(/\s+/gu, ' ').trim();
}

function validarLinea(input: unknown): { linea: GastoFijoLinea } | { errors: LineaErrors } {
  const fields = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const errors: LineaErrors = {};
  const categoria = typeof fields.categoria === 'string' ? normalizarCategoria(fields.categoria) : '';
  if (!categoria) errors.categoria = 'Elige o escribe una categoría.';
  else if ([...categoria].length > GASTO_FIJO_CATEGORIA_MAX || /\p{Cc}/u.test(categoria)) {
    errors.categoria = `Usa hasta ${GASTO_FIJO_CATEGORIA_MAX} caracteres.`;
  }
  const monto = fields.monto;
  if (typeof monto !== 'number' || !Number.isSafeInteger(monto) || monto < 1) {
    errors.monto = 'Ingresa el monto en pesos, sin decimales.';
  }
  let nota: string | null = null;
  if (fields.nota !== undefined && fields.nota !== null) {
    if (typeof fields.nota !== 'string') errors.nota = 'Ingresa la nota como texto.';
    else {
      nota = fields.nota.trim() || null;
      if (nota && [...nota].length > GASTO_FIJO_NOTA_MAX) errors.nota = `Usa hasta ${GASTO_FIJO_NOTA_MAX} caracteres.`;
    }
  }
  return Object.keys(errors).length ? { errors } : { linea: { categoria, monto: monto as number, nota } };
}

export function validarCargaMes(input: unknown):
  { ok: true; carga: GastoFijoCarga } | { ok: false; errors: CargaErrors } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: { formulario: 'Ingresa los gastos del mes.' } };
  }
  const fields = input as Record<string, unknown>;
  const errors: CargaErrors = {};
  if (!esDestinoGastoFijo(fields.destino)) errors.destino = 'Elige un local o Gasto indirecto.';
  const periodo = parsePeriodo(fields.periodo);
  if (!periodo) errors.periodo = 'Elige un mes válido.';
  if (typeof fields.requestId !== 'string' || !recordsUuid.test(fields.requestId)) {
    errors.formulario = 'El envío no tiene un identificador válido. Vuelve a intentarlo.';
  }
  const lineasRaw = fields.lineas;
  if (!Array.isArray(lineasRaw) || lineasRaw.length < 1 || lineasRaw.length > GASTO_FIJO_MAX_LINEAS) {
    errors.formulario ??= `Ingresa entre 1 y ${GASTO_FIJO_MAX_LINEAS} gastos.`;
    return { ok: false, errors };
  }
  const lineas: GastoFijoLinea[] = [];
  const lineErrors: Record<number, LineaErrors> = {};
  lineasRaw.forEach((raw, index) => {
    const result = validarLinea(raw);
    if ('errors' in result) lineErrors[index] = result.errors;
    else lineas.push(result.linea);
  });
  if (Object.keys(lineErrors).length) errors.lineas = lineErrors;
  if (Object.keys(errors).length || !periodo) return { ok: false, errors };
  return { ok: true, carga: {
    destino: fields.destino as GastoFijoDestino, ...periodo, requestId: fields.requestId as string, lineas,
  } };
}

export function validarCorreccion(input: unknown):
  { ok: true; cambios: GastoFijoCambios } | { ok: false; errors: LineaErrors & { periodo?: string } } {
  const linea = validarLinea(input);
  const periodo = input && typeof input === 'object' ? parsePeriodo((input as Record<string, unknown>).periodo) : null;
  const errors = { ...('errors' in linea ? linea.errors : {}), ...(periodo ? {} : { periodo: 'Elige un mes válido.' }) };
  if (Object.keys(errors).length || 'errors' in linea || !periodo) return { ok: false, errors };
  return { ok: true, cambios: { ...linea.linea, ...periodo } };
}

export type GastoFijoFiltros = {
  destino: GastoFijoDestino | null;
  desde: GastoFijoPeriodo | null;
  hasta: GastoFijoPeriodo | null;
  categoria: string | null;
  pagina: number;
};

export function validarFiltrosGastoFijo(params: URLSearchParams): GastoFijoFiltros | null {
  const destinoRaw = params.get('destino');
  const desdeRaw = params.get('desde');
  const hastaRaw = params.get('hasta');
  const categoriaRaw = params.get('categoria');
  const pagina = params.get('pagina') ?? '1';
  const destino = destinoRaw === null ? null : (esDestinoGastoFijo(destinoRaw) ? destinoRaw : undefined);
  const desde = desdeRaw === null ? null : parsePeriodo(desdeRaw) ?? undefined;
  const hasta = hastaRaw === null ? null : parsePeriodo(hastaRaw) ?? undefined;
  const categoria = categoriaRaw === null ? null : normalizarCategoria(categoriaRaw);
  if (destino === undefined || desde === undefined || hasta === undefined || !/^[1-9][0-9]{0,6}$/.test(pagina)
    || (categoria !== null && (!categoria || [...categoria].length > GASTO_FIJO_CATEGORIA_MAX || /\p{Cc}/u.test(categoria)))
    || (desde && hasta && desde.anio * 12 + desde.mes > hasta.anio * 12 + hasta.mes)) return null;
  return { destino, desde, hasta, categoria, pagina: Number(pagina) };
}
