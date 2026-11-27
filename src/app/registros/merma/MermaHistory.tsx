import { AlertCircle, History, LoaderCircle } from 'lucide-react';
import React, { useEffect, useId, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { RECORDS_BRANCHES } from '@/lib/gestion-locales/invoice-contract';
import { MERMA_API_PATH, type MermaRecord } from '@/lib/gestion-locales/merma-contract';
import InvoicePagination from '../facturas/InvoicePagination';
import { branchLabel, controlClass, errorClass, focusClass, panelClass, secondaryButton, type InvoiceScope } from '../facturas/invoice-ui';
import MermaDetail, { MermaDate } from './MermaDetail';
import { mermaCurrency, requestLabel, statusLabel, type MermaQuery } from './merma-ui';

type HistoryResult = { error: string } | { rows: MermaRecord[]; more: boolean };

function MermaStatus({ merma }: { merma: MermaRecord }) {
  const className = merma.estado === 'anulada'
    ? 'border-[var(--risk-border)] text-[var(--risk-text)]'
    : 'border-[var(--border-2)] text-[var(--brand-navy)]';
  return (
    <>
      <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${className}`}>{statusLabel[merma.estado]}</span>
      {merma.solicitud && (
        <span className="mt-1 block text-xs font-semibold text-[var(--brand-navy)]">Pendiente de {requestLabel[merma.solicitud]}</span>
      )}
    </>
  );
}

function MermaRows({ rows, active, onOpen }: {
  rows: MermaRecord[];
  active?: string;
  onOpen: (merma: MermaRecord, button: HTMLButtonElement) => void;
}) {
  function productButton(merma: MermaRecord) {
    return (
      <button type="button" aria-label={`Ver merma de ${merma.producto}`} aria-expanded={active === merma.id}
        onClick={(event) => onOpen(merma, event.currentTarget)}
        className={`min-h-11 max-w-full rounded-lg text-left text-[13px] font-bold text-[var(--brand-navy)] underline-offset-2 hover:underline [overflow-wrap:anywhere] ${focusClass}`}>
        {merma.producto}
      </button>
    );
  }
  return (
    <>
      <ul className="divide-y divide-[var(--border)] lg:hidden">
        {rows.map((merma) => (
          <li key={merma.id} className="px-4 pb-4 pt-2 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              {productButton(merma)}
              <span className="font-bold tabular-nums [overflow-wrap:anywhere]">{mermaCurrency.format(merma.monto)}</span>
            </div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[13px] [overflow-wrap:anywhere]">
              <div><dt className="text-[var(--text-2)]">Sucursal</dt><dd>{branchLabel(merma.sucursal)}</dd></div>
              <div><dt className="text-[var(--text-2)]">Fecha</dt><dd><MermaDate date={merma.fecha} /></dd></div>
              <div><dt className="text-[var(--text-2)]">Tipo</dt><dd>{merma.tipo}</dd></div>
              <div><dt className="sr-only">Estado</dt><dd><MermaStatus merma={merma} /></dd></div>
            </dl>
          </li>
        ))}
      </ul>
      <table className="hidden w-full table-fixed border-collapse text-left text-[13px] lg:table" aria-label="Mermas registradas">
        <thead className="bg-[var(--hover)] text-xs text-[var(--text-2)]">
          <tr>
            <th scope="col" className="w-[25%] py-3 pl-5 pr-2">Producto o descripción</th>
            <th scope="col" className="w-[16%] px-2 py-3">Sucursal</th>
            <th scope="col" className="w-[16%] px-2 py-3">Tipo</th>
            <th scope="col" className="w-[14%] px-2 py-3">Fecha</th>
            <th scope="col" className="w-[14%] px-2 py-3 text-right">Monto (CLP)</th>
            <th scope="col" className="w-[15%] py-3 pl-2 pr-5">Estado</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border)]">
          {rows.map((merma) => (
            <tr key={merma.id} className="[overflow-wrap:anywhere]">
              <th scope="row" className="py-1 pl-5 pr-2">{productButton(merma)}</th>
              <td className="px-2 py-2">{branchLabel(merma.sucursal)}</td>
              <td className="px-2 py-2">{merma.tipo}</td>
              <td className="px-2 py-2"><MermaDate date={merma.fecha} /></td>
              <td className="px-2 py-2 text-right font-semibold tabular-nums">{mermaCurrency.format(merma.monto)}</td>
              <td className="py-2 pl-2 pr-5"><MermaStatus merma={merma} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export default function MermaHistory({ scope, today, query, setQuery }: {
  scope: InvoiceScope;
  today: string;
  query: MermaQuery;
  setQuery: Dispatch<SetStateAction<MermaQuery>>;
}) {
  const filterId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [response, setResponse] = useState<{ query: MermaQuery; result: HistoryResult }>();
  const [selection, setSelection] = useState<{ query: MermaQuery; merma: MermaRecord; trigger: HTMLButtonElement }>();
  const [confirmation, setConfirmation] = useState<{ query: MermaQuery; message: string }>();
  const current = response?.query === query ? response.result : undefined;
  const selected = selection?.query === query ? selection : undefined;

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (scope.role === 'admin' && query.branch) params.set('sucursal', query.branch);
    if (query.month) params.set('mes', query.month);
    if (query.page > 1) params.set('pagina', String(query.page));
    const endpoint = params.size ? `${MERMA_API_PATH}?${params}` : MERMA_API_PATH;
    const fallback = 'No se pudo cargar el historial de mermas.';
    async function load() {
      try {
        const response = await fetch(endpoint, { cache: 'no-store', signal: controller.signal });
        const body: { mermas?: MermaRecord[]; hayMas?: boolean; message?: string } | null = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        const result = response.ok && Array.isArray(body?.mermas)
          ? { rows: body.mermas, more: body.hayMas === true }
          : { error: body?.message || fallback };
        setResponse({ query, result });
      } catch {
        if (!controller.signal.aborted) setResponse({ query, result: { error: fallback } });
      }
    }
    void load();
    return () => controller.abort();
  }, [query, scope.role]);

  function reload() {
    heading.current?.focus();
    setSelection(undefined);
    setQuery({ ...query });
  }

  function changed(message: string, date: string) {
    heading.current?.focus();
    setSelection((current) => current?.merma.id === selected?.merma.id ? undefined : current);
    const month = query.month ? date.slice(0, 7) : '';
    const next = { ...query, month, page: month !== query.month ? 1 : query.page };
    setConfirmation({ query: next, message });
    setQuery((current) => current === query ? next : { ...current });
  }

  return (
    <section aria-labelledby="merma-history-title" className={panelClass}>
      <div className="space-y-3 border-b border-[var(--border)] p-4 sm:flex sm:flex-wrap sm:items-end sm:justify-between sm:gap-3 sm:space-y-0 sm:px-5">
        <div className="flex min-h-11 items-center gap-2.5">
          <History aria-hidden="true" className="size-[18px] shrink-0 text-[var(--brand-navy)]" />
          <h2 id="merma-history-title" ref={heading} tabIndex={-1} className="text-[15px] font-bold">Historial de mermas</h2>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {scope.role === 'admin' && (
            <div className="min-w-0 grow sm:grow-0">
              <label htmlFor={filterId + '-branch'} className="mb-1.5 block text-[13px] font-semibold">Filtrar por sucursal</label>
              <select id={filterId + '-branch'} value={query.branch} className={controlClass}
                onChange={(event) => setQuery({ ...query, branch: event.target.value, page: 1 })}>
                <option value="">Todas las sucursales</option>
                {RECORDS_BRANCHES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </select>
            </div>
          )}
          <div className="min-w-0 grow sm:grow-0">
            <label htmlFor={filterId + '-month'} className="mb-1.5 block text-[13px] font-semibold">Filtrar por mes</label>
            <input id={filterId + '-month'} type="month" value={query.month} className={controlClass}
              onChange={(event) => setQuery({ ...query, month: event.target.value, page: 1 })} />
          </div>
          {query.month && (
            <button type="button" className={secondaryButton} onClick={() => setQuery({ ...query, month: '', page: 1 })}>
              Quitar filtro de mes
            </button>
          )}
        </div>
      </div>
      {confirmation?.query === query && <p role="status" className="border-b border-[var(--border)] px-4 py-3 text-sm font-semibold text-[var(--brand-navy)] sm:px-5">{confirmation.message}</p>}
      {selected && (
        <MermaDetail key={selected.merma.id} scope={scope} merma={selected.merma} today={today} reload={reload}
          onChanged={changed} close={() => { selected.trigger.focus(); setSelection(undefined); }} />
      )}
      {!current ? (
        <p role="status" className="flex items-center gap-2 px-4 py-6 text-sm text-[var(--text-2)] sm:px-5">
          <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" /> Cargando mermas…
        </p>
      ) : 'error' in current ? (
        <div className="flex flex-wrap items-center gap-2 p-4 sm:px-5">
          <p role="alert" className={errorClass}><AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{current.error}</p>
          <button type="button" className={secondaryButton} onClick={reload}>Reintentar carga</button>
        </div>
      ) : (
        <>
          {current.rows.length ? (
            <MermaRows rows={current.rows} active={selected?.merma.id}
              onOpen={(merma, trigger) => setSelection({ query, merma, trigger })} />
          ) : (
            <p className="px-4 py-6 text-sm text-[var(--text-2)] sm:px-5">
              {query.branch || query.month ? 'No hay mermas para los filtros seleccionados.' : 'Aún no hay mermas registradas.'}
            </p>
          )}
          <InvoicePagination label="Paginación de mermas" page={query.page} more={current.more}
            change={(page) => setQuery({ ...query, page })} />
        </>
      )}
    </section>
  );
}
