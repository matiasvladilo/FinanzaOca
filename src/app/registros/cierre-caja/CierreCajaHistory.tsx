import { AlertCircle, History, LoaderCircle } from 'lucide-react';
import React, { useEffect, useId, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { CASH_API_PATH, type CashRecord } from '@/lib/gestion-locales/cash-contract';
import { RECORDS_BRANCHES } from '@/lib/gestion-locales/invoice-contract';
import InvoicePagination from '../facturas/InvoicePagination';
import { branchLabel, controlClass, errorClass, focusClass, panelClass, secondaryButton, type InvoiceScope } from '../facturas/invoice-ui';
import CierreCajaDetail from './CierreCajaDetail';
import { cashCurrency, cashPayments, cashRequestLabel, cashStateLabel, cashTimestamp, formatCashDate } from './cash-ui';

type HistoryQuery = { branch: string; month: string; page: number; pending: boolean };
type HistoryResult = { error: string } | { rows: CashRecord[]; more: boolean };

const columns = ['Fecha', 'Sucursal', 'Responsable', ...cashPayments.map(({ label }) => label), 'Total ventas', 'Registrado por', 'Estado'];

function CashStatus({ cash }: { cash: CashRecord }) {
  const className = cash.estado === 'anulada'
    ? 'border-[var(--risk-border)] text-[var(--risk-text)]'
    : 'border-[var(--border-2)] text-[var(--brand-navy)]';
  return (
    <>
      <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${className}`}>{cashStateLabel[cash.estado]}</span>
      {cash.solicitud && (
        <span className="mt-1 block text-xs font-semibold text-[var(--brand-navy)]">Pendiente de {cashRequestLabel[cash.solicitud]}</span>
      )}
    </>
  );
}

function Audit({ cash }: { cash: CashRecord }) {
  return (
    <>
      <span className="block [overflow-wrap:anywhere]">{cash.creadoPor}</span>
      <time className="mt-0.5 block text-xs text-[var(--text-2)]" dateTime={cash.creadoEn}>
        {cashTimestamp.format(new Date(cash.creadoEn))}
      </time>
    </>
  );
}

function CashRows({ rows, active, onOpen }: {
  rows: CashRecord[];
  active?: string;
  onOpen: (cash: CashRecord, button: HTMLButtonElement) => void;
}) {
  function dateButton(cash: CashRecord) {
    const date = formatCashDate(cash.fecha);
    return (
      <button type="button" aria-label={`Ver cierre de ${branchLabel(cash.sucursal)} del ${date}`} aria-expanded={active === cash.id}
        onClick={(event) => onOpen(cash, event.currentTarget)}
        className={`min-h-11 rounded-lg text-left text-[13px] font-semibold text-[var(--brand-navy)] underline underline-offset-2 hover:decoration-2 ${focusClass}`}>
        <time className="whitespace-nowrap tabular-nums" dateTime={cash.fecha}>{date}</time>
      </button>
    );
  }
  return (
    <>
      <ul className="divide-y divide-[var(--border)] xl:hidden">
        {rows.map((cash) => (
          <li key={cash.id} className="p-4 sm:px-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold">{branchLabel(cash.sucursal)}</p>
                {dateButton(cash)}
              </div>
              <div className="max-w-full text-right text-[var(--brand-navy)]">
                <p className="text-xs font-semibold">Total ventas</p>
                <p className="text-lg font-bold tabular-nums [overflow-wrap:anywhere]">{cashCurrency.format(cash.totalVentas)}</p>
              </div>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[13px] sm:grid-cols-3">
              {cashPayments.map(({ name, label }) => (
                <div key={name} className="min-w-0">
                  <dt className="text-[var(--text-2)]">{label}</dt>
                  <dd className="font-medium tabular-nums [overflow-wrap:anywhere]">{cashCurrency.format(cash[name])}</dd>
                </div>
              ))}
              <div className="min-w-0">
                <dt className="text-[var(--text-2)]">Responsable</dt>
                <dd className="font-medium [overflow-wrap:anywhere]">{cash.responsable}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[var(--text-2)]">Registrado por</dt>
                <dd><Audit cash={cash} /></dd>
              </div>
              <div><dt className="sr-only">Estado</dt><dd><CashStatus cash={cash} /></dd></div>
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden xl:block">
        <table aria-label="Cierres de caja" className="w-full table-fixed border-collapse text-left text-[13px]">
          <thead className="bg-[var(--bg)] text-xs font-semibold text-[var(--text-2)]">
            <tr>
              {columns.map((label, index) => (
                <th key={label} scope="col" className={`px-2 py-3 first:pl-5 last:pr-5 ${index >= 3 && index <= 6 ? 'text-right' : ''}`}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {rows.map((cash) => (
              <tr key={cash.id} className="align-top">
                <th scope="row" className="py-1 pl-5 pr-2 text-left">{dateButton(cash)}</th>
                <td className="px-2 py-3 font-medium">{branchLabel(cash.sucursal)}</td>
                <td className="px-2 py-3 [overflow-wrap:anywhere]">{cash.responsable}</td>
                {cashPayments.map(({ name }) => (
                  <td key={name} className="px-2 py-3 text-right tabular-nums [overflow-wrap:anywhere]">{cashCurrency.format(cash[name])}</td>
                ))}
                <td className="px-2 py-3 text-right font-bold tabular-nums text-[var(--brand-navy)] [overflow-wrap:anywhere]">{cashCurrency.format(cash.totalVentas)}</td>
                <td className="px-2 py-3"><Audit cash={cash} /></td>
                <td className="py-3 pl-2 pr-5"><CashStatus cash={cash} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function CierreCajaHistory({ scope, today, query, setQuery }: {
  scope: InvoiceScope;
  today: string;
  query: HistoryQuery;
  setQuery: Dispatch<SetStateAction<HistoryQuery>>;
}) {
  const filterId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [response, setResponse] = useState<{ query: HistoryQuery; value: HistoryResult }>();
  const [selection, setSelection] = useState<{ query: HistoryQuery; cash: CashRecord; trigger: HTMLButtonElement }>();
  const [confirmation, setConfirmation] = useState<{ query: HistoryQuery; message: string }>();
  const selected = selection?.query === query ? selection : undefined;
  const result = response?.query === query ? response.value : undefined;
  const hasFilters = Boolean(query.branch || query.month);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    // La bandeja es excluyente con los filtros: el servidor rechaza la mezcla.
    if (query.pending) {
      params.set('porRevisar', '1');
    } else {
      if (scope.role === 'admin' && query.branch) params.set('sucursal', query.branch);
      if (query.month) params.set('mes', query.month);
    }
    if (query.page > 1) params.set('pagina', String(query.page));
    const endpoint = params.size ? `${CASH_API_PATH}?${params}` : CASH_API_PATH;
    const fallback = 'No se pudo cargar el historial de cierres.';
    async function load() {
      try {
        const res = await fetch(endpoint, { cache: 'no-store', signal: controller.signal });
        const body = await res.json().catch(() => null);
        if (controller.signal.aborted) return;
        const value = res.ok && Array.isArray(body?.cierres)
          ? { rows: body.cierres, more: body.hayMas === true }
          : { error: body?.message || fallback };
        setResponse({ query, value });
      } catch {
        if (!controller.signal.aborted) setResponse({ query, value: { error: fallback } });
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

  // Cambiar de vista limpia los filtros, que son excluyentes con la bandeja, y
  // vuelve a la primera página: la paginación de una vista no sirve en la otra.
  function changeView(pending: boolean) {
    if (pending === query.pending) return;
    setSelection(undefined);
    setConfirmation(undefined);
    setQuery({ branch: '', month: '', page: 1, pending });
  }

  function changed(message: string, date: string) {
    heading.current?.focus();
    setSelection((current) => current?.cash.id === selected?.cash.id ? undefined : current);
    const month = query.month ? date.slice(0, 7) : '';
    const next = { ...query, month, page: month !== query.month ? 1 : query.page };
    setConfirmation({ query: next, message });
    setQuery((current) => current === query ? next : { ...current });
  }

  return (
    <section aria-labelledby="cash-history-title" className={panelClass}>
      <div className="space-y-3 border-b border-[var(--border)] p-4 sm:flex sm:flex-wrap sm:items-end sm:justify-between sm:gap-3 sm:space-y-0 sm:px-5">
        <div className="flex min-h-11 items-center gap-2.5">
          <History aria-hidden="true" className="size-[18px] shrink-0 text-[var(--brand-navy)]" />
          <h2 id="cash-history-title" ref={heading} tabIndex={-1} className="text-[15px] font-bold">Historial de cierres</h2>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {scope.role === 'admin' && (
            <div role="group" aria-label="Vista de cierres" className="flex flex-wrap gap-2">
              <button type="button" aria-pressed={!query.pending} onClick={() => changeView(false)}
                className={`${secondaryButton} aria-pressed:bg-[var(--active-bg)]`}>Todos</button>
              <button type="button" aria-pressed={query.pending} onClick={() => changeView(true)}
                className={`${secondaryButton} aria-pressed:bg-[var(--active-bg)]`}>Por revisar</button>
            </div>
          )}
          {scope.role === 'admin' && !query.pending && (
            <div className="min-w-0 grow sm:grow-0">
              <label htmlFor={filterId + '-branch'} className="mb-1.5 block text-[13px] font-semibold">Filtrar por sucursal</label>
              <select id={filterId + '-branch'} value={query.branch} className={controlClass}
                onChange={(event) => setQuery({ ...query, branch: event.target.value, page: 1 })}>
                <option value="">Todas las sucursales</option>
                {RECORDS_BRANCHES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </select>
            </div>
          )}
          {!query.pending && (
            <>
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
            </>
          )}
        </div>
      </div>
      {confirmation?.query === query && (
        <p role="status" className="border-b border-[var(--border)] px-4 py-3 text-sm font-semibold text-[var(--brand-navy)] sm:px-5">
          {confirmation.message}
        </p>
      )}
      {selected && (
        <CierreCajaDetail key={selected.cash.id} scope={scope} cash={selected.cash} today={today} reload={reload}
          onChanged={changed} close={() => { selected.trigger.focus(); setSelection(undefined); }} />
      )}
      {!result ? (
        <p role="status" className="flex items-center gap-2 px-4 py-6 text-sm text-[var(--text-2)] sm:px-5">
          <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" /> Cargando cierres…
        </p>
      ) : 'error' in result ? (
        <div className="flex flex-wrap items-center gap-2 p-4 sm:px-5">
          <p role="alert" className={errorClass}>
            <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{result.error}
          </p>
          <button type="button" className={secondaryButton} onClick={reload}>Reintentar carga</button>
        </div>
      ) : (
        <>
          {result.rows.length ? (
            <CashRows rows={result.rows} active={selected?.cash.id}
              onOpen={(cash, trigger) => setSelection({ query, cash, trigger })} />
          ) : (
            <p className="px-4 py-6 text-sm text-[var(--text-2)] sm:px-5">
              {query.pending
                ? 'No hay solicitudes por revisar.'
                : hasFilters ? 'No hay cierres para los filtros seleccionados.' : 'Aún no hay cierres de caja registrados.'}
            </p>
          )}
          <InvoicePagination label="Paginación de cierres" page={query.page} more={result.more}
            change={(page) => setQuery({ ...query, page })} />
        </>
      )}
    </section>
  );
}
