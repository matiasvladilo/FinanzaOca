// src/lib/gestion-locales/gasto-fijo-store.ts
import 'server-only';

import {
  GASTO_FIJO_COLUMNS, GASTO_FIJO_PAGE_SIZE, periodoFecha,
  type GastoFijoAction, type GastoFijoCambios, type GastoFijoCarga, type GastoFijoDestino,
  type GastoFijoEvento, type GastoFijoPeriodo, type GastoFijoRecord, type GastoFijoResumen,
} from './gasto-fijo-contract';
import type { GastoFijoFiltros } from './gasto-fijo-input';
import { openRecordsRelay, RecordsStoreError } from './records-staging';

const PAGINA_LECTURA = 1000; // tope por defecto de filas por respuesta de PostgREST en Supabase

function filtrar(query: URLSearchParams, f: Omit<GastoFijoFiltros, 'pagina'>) {
  if (f.destino) query.set('destino', 'eq.' + f.destino);
  if (f.desde && f.hasta) query.set('and', `(periodo.gte.${periodoFecha(f.desde)},periodo.lte.${periodoFecha(f.hasta)})`);
  else if (f.desde) query.set('periodo', 'gte.' + periodoFecha(f.desde));
  else if (f.hasta) query.set('periodo', 'lte.' + periodoFecha(f.hasta));
  if (f.categoria) {
    // Igualdad sin distinguir mayúsculas, como el total: se escapan \, % y _ (la barra primero).
    // PostgREST convierte * en % y no se puede escapar; queda como _ (un carácter cualquiera).
    query.set('categoria', 'ilike.' + f.categoria.replace(/[\\%_]/g, '\\$&').replace(/\*/g, '_'));
  }
  return query;
}

export async function openGastoFijoStore(session: string | undefined) {
  const { call, readRows } = await openRecordsRelay(session, '/gastos-fijos');
  return {
    list(f: GastoFijoFiltros) {
      return readRows<GastoFijoRecord>('', filtrar(new URLSearchParams({
        select: GASTO_FIJO_COLUMNS, order: 'periodo.desc,destino.asc,categoria.asc,id.asc',
        limit: String(GASTO_FIJO_PAGE_SIZE + 1), offset: String((f.pagina - 1) * GASTO_FIJO_PAGE_SIZE),
      }), f));
    },
    mes(destino: GastoFijoDestino, periodo: GastoFijoPeriodo) {
      return readRows<GastoFijoRecord>('', new URLSearchParams({
        select: GASTO_FIJO_COLUMNS, destino: 'eq.' + destino, periodo: 'eq.' + periodoFecha(periodo),
        estado: 'eq.registrado', order: 'categoria.asc,id.asc', limit: '200',
      }));
    },
    async resumen(f: GastoFijoFiltros): Promise<GastoFijoResumen> {
      const query = new URLSearchParams({
        p_destino: f.destino ?? '', p_desde: f.desde ? periodoFecha(f.desde) : '',
        p_hasta: f.hasta ? periodoFecha(f.hasta) : '', p_categoria: f.categoria ?? '',
      });
      // PostgREST no manda NULL por query: se omiten los parámetros vacíos.
      for (const [k, v] of [...query]) if (!v) query.delete(k);
      const [row] = await readRows<{ cantidad: number; total: number | string }>('/resumen', query);
      return { cantidad: Number(row?.cantidad ?? 0), total: Number(row?.total ?? 0) };
    },
    async guardar(carga: GastoFijoCarga) {
      const n = await call('/guardar', null, {
        p_request_id: carga.requestId, p_destino: carga.destino, p_anio: carga.anio, p_mes: carga.mes,
        p_lineas: carga.lineas,
      });
      if (typeof n !== 'number') throw new RecordsStoreError('upstream');
      return n;
    },
    eventos(id: string) {
      return readRows<GastoFijoEvento>('/historial', new URLSearchParams({
        select: 'id,tipo:event_type,motivo:reason,actor,creadoEn:created_at',
        gasto_fijo_id: 'eq.' + id, order: 'created_at.desc,id.desc', limit: '100',
      }));
    },
    async accion(input: { id: string; revision: number; accion: GastoFijoAction; motivo: string; cambios: GastoFijoCambios | null }) {
      await call('/accion', null, {
        p_id: input.id, p_revision: input.revision, p_accion: input.accion, p_motivo: input.motivo, p_cambios: input.cambios,
      });
    },
  };
}

/** Para informes: sin sesión, solo lectura, solo lo registrado del rango. */
export async function readGastosFijosRegistrados(desde: GastoFijoPeriodo, hasta: GastoFijoPeriodo) {
  const { readRows } = await openRecordsRelay(undefined, '/gastos-fijos', 'gasto-fijo-lectura');
  const filas: { destino: GastoFijoDestino; categoria: string; monto: number }[] = [];
  // Se pide hasta una página vacía: si max_rows es menor que el límite, una
  // página corta no significa que sea la última.
  for (let offset = 0; ; offset = filas.length) {
    const pagina = await readRows<{ destino: GastoFijoDestino; categoria: string; monto: number }>('', new URLSearchParams({
      select: 'destino,categoria,monto', estado: 'eq.registrado',
      and: `(periodo.gte.${periodoFecha(desde)},periodo.lte.${periodoFecha(hasta)})`,
      order: 'id.asc', limit: String(PAGINA_LECTURA), offset: String(offset),
    }));
    if (!pagina.length) return filas;
    filas.push(...pagina);
  }
}
