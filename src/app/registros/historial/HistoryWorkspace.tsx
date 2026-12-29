'use client';

import { Filter } from 'lucide-react';
import React, { useEffect, useState, type FormEvent } from 'react';
import {
  HISTORY_API_PATH, historyActions, historyModules, historyStates, type HistoryEvent,
} from '@/lib/gestion-locales/history-contract';
import { RECORDS_BRANCHES } from '@/lib/gestion-locales/invoice-contract';
import InvoicePagination from '../facturas/InvoicePagination';
import { branchLabel, controlClass, panelClass, primaryButton, secondaryButton, type InvoiceScope } from '../facturas/invoice-ui';

const emptyFilters = { modulo: '', registro: '', sucursal: '', desde: '', hasta: '', actor: '', estado: '', accion: '' };
type Query = typeof emptyFilters & { page: number };
type HistoryResult = { error: string } | { rows: HistoryEvent[]; more: boolean };

const chileDateTime = new Intl.DateTimeFormat('es-CL', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago',
});
const pesos = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' });
const monetaryFields = new Set(['total_factura', 'monto', 'total_ventas', 'efectivo', 'tarjetas', 'transferencias']);
const snapshotLabels: Record<string, string> = {
  proveedor: 'Proveedor', numero_factura: 'Número de factura', total_factura: 'Total factura',
  tipo: 'Tipo', subtipo: 'Subtipo', medio_pago: 'Medio de pago', numero_cheque: 'Número de cheque',
  producto: 'Producto o descripción', monto: 'Monto', estado: 'Estado', solicitud: 'Solicitud',
  fecha: 'Fecha de ingreso', fecha_emision: 'Fecha de vencimiento', fecha_imputacion: 'Fecha de imputación',
  responsable: 'Responsable', total_ventas: 'Total ventas', efectivo: 'Efectivo final', tarjetas: 'Tarjetas',
  transferencias: 'Transferencias', observacion: 'Observación', confirmed_by: 'Confirmado por', cerrado: 'Período cerrado',
  categoria: 'Categoría', anio: 'Año', mes: 'Mes', nota: 'Nota',
};
// Gastos fijos guarda el estado en masculino en el snapshot; el resto usa `historyStates`.
const gastoFijoStates: Record<string, string> = { registrado: 'Registrado', anulado: 'Anulado' };

function snapshotValue(modulo: HistoryEvent['modulo'], field: string, value: unknown) {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  if (typeof value === 'number' && monetaryFields.has(field)) return pesos.format(value);
  if (modulo === 'gastos-fijos' && field === 'estado' && typeof value === 'string' && Object.hasOwn(gastoFijoStates, value)) {
    return gastoFijoStates[value];
  }
  if (field === 'estado' && typeof value === 'string' && Object.hasOwn(historyStates, value)) {
    return historyStates[value as keyof typeof historyStates];
  }
  if (field === 'solicitud' && value === 'correccion') return 'Corrección';
  if (field === 'solicitud' && value === 'anulacion') return 'Anulación';
  return String(value);
}

function EventDetails({ event }: { event: HistoryEvent }) {
  const fields = Object.keys(snapshotLabels).filter((key) => {
    const current = event.actual[key];
    return event.anterior ? current !== event.anterior[key] : current !== undefined && current !== null;
  });

  return (
    <details className="mt-2 text-sm">
      <summary className="w-fit cursor-pointer rounded-md px-1 py-2 font-semibold text-[var(--brand-navy)]">Ver detalle</summary>
      {event.motivo && <p className="mb-2 [overflow-wrap:anywhere]"><span className="font-semibold">Motivo</span> · {event.motivo}</p>}
      {fields.length > 0 && (
        <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {fields.map((field) => (
            <div key={field} className="min-w-0 rounded-lg bg-[var(--bg)] px-3 py-2 [overflow-wrap:anywhere]">
              <dt className="mb-1 text-[13px] font-semibold">{snapshotLabels[field]}</dt>
              <dd className="text-[13px]">
                {event.anterior && <span className="block text-[var(--text-2)]">Antes · {snapshotValue(event.modulo, field, event.anterior[field])}</span>}
                <span>{event.anterior && 'Después · '}<span className="font-medium">{snapshotValue(event.modulo, field, event.actual[field])}</span></span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      <p className="mt-2 text-xs text-[var(--text-2)] [overflow-wrap:anywhere]">ID del registro · {event.registroId}</p>
    </details>
  );
}

function HistoryRow({ event }: { event: HistoryEvent }) {
  const branch = event.sucursal && (event.sucursal === 'indirecto' ? 'Gasto indirecto' : branchLabel(event.sucursal));
  const destination = event.destino && branchLabel(event.destino);
  return (
    <li className="px-4 py-3 sm:px-5">
      <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr]">
        <div className="min-w-0">
          <p className="font-semibold">{historyActions[event.accion] ?? event.accion}</p>
          <p className="text-[13px] text-[var(--text-2)] [overflow-wrap:anywhere]">
            {historyModules[event.modulo]}{event.referencia && <> · <span>{event.referencia}</span></>}
          </p>
        </div>
        <div className="min-w-0 text-[13px]">
          {branch && <p>{branch}{destination && ' → ' + destination}</p>}
          {event.estado && <p className="text-[var(--text-2)]">{historyStates[event.estado]}</p>}
        </div>
        <div className="min-w-0 text-[13px]">
          <p className="font-medium [overflow-wrap:anywhere]">{event.actor}</p>
          <time dateTime={event.fechaHora} className="text-[var(--text-2)]">{chileDateTime.format(new Date(event.fechaHora))}</time>
        </div>
      </div>
      <EventDetails event={event} />
    </li>
  );
}

export default function HistoryWorkspace({ scope, initialModule = '', initialRecord = '' }: {
  scope: InvoiceScope;
  initialModule?: string;
  initialRecord?: string;
}) {
  const [filters, setFilters] = useState(() => ({ ...emptyFilters, modulo: initialModule, registro: initialRecord }));
  const [query, setQuery] = useState<Query>(() => ({ ...filters, page: 1 }));
  const [response, setResponse] = useState<{ query: Query; value: HistoryResult }>();
  const result = response?.query === query ? response.value : undefined;

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    for (const name of Object.keys(emptyFilters) as Array<keyof typeof emptyFilters>) {
      if (query[name]) params.set(name, query[name]);
    }
    if (query.page > 1) params.set('pagina', String(query.page));
    const fallback = 'No se pudo cargar el historial.';
    async function load() {
      try {
        const res = await fetch(HISTORY_API_PATH + (params.size ? '?' + params : ''), {
          cache: 'no-store', signal: controller.signal,
        });
        const body = await res.json().catch(() => null);
        if (controller.signal.aborted) return;
        const value = res.ok && Array.isArray(body?.eventos)
          ? { rows: body.eventos, more: body.hayMas === true }
          : { error: body?.message || fallback };
        setResponse({ query, value });
      } catch {
        if (!controller.signal.aborted) setResponse({ query, value: { error: fallback } });
      }
    }
    void load();
    return () => controller.abort();
  }, [query]);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQuery({ ...filters, actor: filters.actor.trim(), page: 1 });
  }

  function clearFilters() {
    setFilters(emptyFilters);
    setQuery({ ...emptyFilters, page: 1 });
    if (initialModule || initialRecord) {
      const url = new URL(window.location.href);
      url.searchParams.delete('modulo');
      url.searchParams.delete('registro');
      window.history.replaceState(null, '', url);
    }
  }

  const selects = [
    { name: 'modulo', label: 'Módulo', options: Object.entries(historyModules).filter(([id]) => scope.role === 'admin' || (id !== 'periodos' && id !== 'gastos-fijos')) },
    ...(scope.role === 'admin' ? [{ name: 'sucursal', label: 'Sucursal', options: RECORDS_BRANCHES.map(({ id, label }) => [id, label]) }] : []),
    { name: 'estado', label: 'Estado', options: Object.entries(historyStates) },
    { name: 'accion', label: 'Acción', options: Object.entries(historyActions).filter(([id]) => scope.role === 'admin' || (id !== 'cerrar' && id !== 'reabrir')) },
  ] satisfies Array<{ name: string; label: string; options: string[][] }>;

  return (
    <div className="space-y-4 sm:space-y-5">
      {query.registro && (
        <div className={`${panelClass} px-4 py-3 text-sm sm:px-5`}>
          <p className="font-semibold text-[var(--brand-navy)]">Estás viendo la auditoría de este registro.</p>
          <p className="mt-1 text-xs text-[var(--text-2)] [overflow-wrap:anywhere]">{query.registro}</p>
        </div>
      )}
      <form onSubmit={apply} className={panelClass}>
        <div className="flex items-center gap-2.5 border-b border-[var(--border)] px-4 py-3 sm:px-5">
          <Filter aria-hidden="true" className="size-4 text-[var(--brand-navy)]" />
          <h2 className="text-[15px] font-bold">Filtros del historial</h2>
        </div>
        <div className="grid gap-3 p-4 sm:grid-cols-2 sm:px-5 lg:grid-cols-4">
          {selects.map(({ name, label, options }) => (
            <label key={name} className="min-w-0 space-y-1.5 text-[13px] font-semibold">
              <span>{label}</span>
              <select value={filters[name as keyof typeof emptyFilters]} className={controlClass}
                onChange={(event) => setFilters({ ...filters, [name]: event.target.value })}>
                <option value="">Todos</option>
                {options.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
              </select>
            </label>
          ))}
          <label className="min-w-0 space-y-1.5 text-[13px] font-semibold">
            <span>Desde</span>
            <input type="date" className={controlClass} value={filters.desde} max={filters.hasta || undefined}
              onChange={(event) => setFilters({ ...filters, desde: event.target.value })} />
          </label>
          <label className="min-w-0 space-y-1.5 text-[13px] font-semibold">
            <span>Hasta</span>
            <input type="date" className={controlClass} value={filters.hasta} min={filters.desde || undefined}
              onChange={(event) => setFilters({ ...filters, hasta: event.target.value })} />
          </label>
          <label className="min-w-0 space-y-1.5 text-[13px] font-semibold">
            <span>Usuario</span>
            <input value={filters.actor} maxLength={100} className={controlClass}
              onChange={(event) => setFilters({ ...filters, actor: event.target.value })} />
          </label>
        </div>
        <div className="flex flex-wrap gap-2 border-t border-[var(--border)] px-4 py-3 sm:px-5">
          <button type="submit" className={primaryButton}>Aplicar filtros</button>
          {Object.values(filters).some(Boolean) && (
            <button type="button" className={secondaryButton} onClick={clearFilters}>Limpiar filtros</button>
          )}
        </div>
      </form>

      <section aria-labelledby="history-events" className={panelClass}>
        <h2 id="history-events" className="border-b border-[var(--border)] px-4 py-3 text-[15px] font-bold sm:px-5">Cambios registrados</h2>
        {!result ? <p role="status" className="px-4 py-5 text-sm text-[var(--text-2)] sm:px-5">Cargando historial…</p>
          : 'error' in result ? (
            <div className="flex flex-wrap items-center gap-3 px-4 py-5 sm:px-5">
              <p role="alert" className="text-sm text-[var(--risk-text)]">{result.error}</p>
              <button type="button" className={secondaryButton} onClick={() => setQuery({ ...query })}>Reintentar</button>
            </div>
          ) : (
            <>
              {result.rows.length ? (
                <ul className="divide-y divide-[var(--border)]">
                  {result.rows.map((event) => <HistoryRow key={event.modulo + event.id} event={event} />)}
                </ul>
              ) : <p className="px-4 py-5 text-sm text-[var(--text-2)] sm:px-5">No hay cambios para esta consulta.</p>}
              <InvoicePagination label="Paginación del historial" page={query.page} more={result.more}
                change={(page) => setQuery({ ...query, page })} />
            </>
          )}
      </section>
    </div>
  );
}
