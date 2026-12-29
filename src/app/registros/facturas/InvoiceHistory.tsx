import { AlertCircle, ChevronRight, FileSearch, LoaderCircle } from 'lucide-react';
import React, { useEffect, useId, useRef, useState } from 'react';
import { INVOICE_API_PATH, RECORDS_BRANCHES, type InvoiceRecord } from '@/lib/gestion-locales/invoice-contract';
import CatalogoSelect from '../CatalogoSelect';
import InvoiceDetail from './InvoiceDetail';
import InvoicePagination from './InvoicePagination';
import { branchLabel, controlClass, errorClass, focusClass, primaryButton, type InvoiceScope } from './invoice-ui';

const currency = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' });
const typeLabel = { INGRESO: 'Ingreso', GASTO: 'Gasto' };
const statusLabel = { registrada: 'Registrada', anulada: 'Anulada' };
const requestLabel = { correccion: 'Corrección pendiente', anulacion: 'Anulación pendiente' };

type HistoryResult = { records: InvoiceRecord[]; more: boolean } | { error: string };

function InvoiceDate({ value }: { value: string }) {
  const [year, month, day] = value.split('-');
  return <time dateTime={value} className="whitespace-nowrap tabular-nums">{day}-{month}-{year}</time>;
}

function InvoiceStatus({ invoice }: { invoice: InvoiceRecord }) {
  const colors = invoice.solicitud
    ? 'border-transparent bg-[var(--active-bg)] text-[var(--brand-navy)]'
    : invoice.estado === 'anulada'
      ? 'border-[var(--risk-border)] text-[var(--risk-text)]'
      : 'border-[var(--border-2)] text-[var(--text-2)]';
  return (
    <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${colors}`}>
      {invoice.solicitud ? requestLabel[invoice.solicitud] : statusLabel[invoice.estado]}
    </span>
  );
}

type OpenInvoice = (invoice: InvoiceRecord, trigger: HTMLButtonElement) => void;

function InvoiceLink({ invoice, onOpen, canReview }: { invoice: InvoiceRecord; onOpen: OpenInvoice; canReview: boolean }) {
  const label = canReview && invoice.solicitud ? 'Revisar' : 'Ver detalle';
  return (
    <button type="button" aria-label={`${label}: ${invoice.proveedor}${invoice.numeroFactura ? `, factura ${invoice.numeroFactura}` : ''}`}
      onClick={(event) => onOpen(invoice, event.currentTarget)}
      className={`inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 text-sm font-semibold text-[var(--brand-navy)] hover:bg-[var(--active-bg)] ${focusClass}`}>
      {label}<ChevronRight aria-hidden="true" className="size-4" />
    </button>
  );
}

function InvoiceList({ records, onOpen, pending, canReview }: {
  records: InvoiceRecord[];
  onOpen: OpenInvoice;
  pending: boolean;
  canReview: boolean;
}) {
  return (
    <>
      <ul className="space-y-3 bg-[var(--bg)] px-3 py-4 sm:px-5 lg:hidden">
        {records.map((invoice) => (
          <li key={invoice.id} className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3.5 pt-3.5 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
              <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <p className="font-semibold">{invoice.proveedor}</p>
                <p className="mt-0.5 text-[var(--text-2)]">{invoice.numeroFactura ? `N.º ${invoice.numeroFactura}` : 'Sin número'}</p>
              </div>
              <p className="max-w-full text-right font-semibold tabular-nums [overflow-wrap:anywhere]">{currency.format(invoice.totalFactura)}</p>
            </div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[13px]">
              <div><dt className="text-[var(--text-2)]">Sucursal</dt><dd>{branchLabel(invoice.sucursal)}</dd></div>
              <div><dt className="text-[var(--text-2)]">Fecha de vencimiento</dt><dd><InvoiceDate value={invoice.fechaEmision} /></dd></div>
              <div><dt className="text-[var(--text-2)]">Tipo</dt><dd>{typeLabel[invoice.tipo]}</dd></div>
              <div><dt className="text-[var(--text-2)]">Fecha de ingreso</dt><dd><InvoiceDate value={invoice.fecha} /></dd></div>
            </dl>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] py-1">
              <InvoiceStatus invoice={invoice} />
              <InvoiceLink invoice={invoice} canReview={canReview} onOpen={onOpen} />
            </div>
          </li>
        ))}
      </ul>
      <table className="hidden w-full table-fixed border-separate border-spacing-0 text-left text-[13px] lg:table"
        aria-label={pending ? 'Facturas por revisar' : 'Historial de facturas'}>
        <thead className="sticky top-0 z-10 bg-[var(--hover)] text-xs font-semibold text-[var(--text-2)] [&_th]:border-b [&_th]:border-[var(--border)]">
          <tr>
            <th scope="col" className="w-[23%] py-3 pl-6 pr-2">Proveedor / folio</th>
            <th scope="col" className="w-[14%] px-2 py-3">Sucursal</th>
            <th scope="col" className="w-[16%] px-2 py-3">Vencimiento / ingreso</th>
            <th scope="col" className="w-[7%] px-2 py-3">Tipo</th>
            <th scope="col" className="w-[12%] px-2 py-3 text-right">Total (CLP)</th>
            <th scope="col" className="w-[15%] px-3 py-3">Estado</th>
            <th scope="col" className="w-[13%] py-3 pl-2 pr-6 text-right">Acción</th>
          </tr>
        </thead>
        <tbody className="[&_td]:border-b [&_td]:border-[var(--border)] [&_th]:border-b [&_th]:border-[var(--border)]">
          {records.map((invoice) => (
            <tr key={invoice.id} className="hover:bg-[var(--hover)] focus-within:bg-[var(--hover)]">
              <th scope="row" className="py-3 pl-6 pr-2 font-semibold [overflow-wrap:anywhere]">
                {invoice.proveedor}
                <span className="mt-0.5 block text-xs font-normal text-[var(--text-2)]">{invoice.numeroFactura ? `N.º ${invoice.numeroFactura}` : 'Sin número'}</span>
              </th>
              <td className="px-2 py-3 [overflow-wrap:anywhere]">{branchLabel(invoice.sucursal)}</td>
              <td className="px-2 py-3">
                <p><span className="sr-only">Vencimiento </span><InvoiceDate value={invoice.fechaEmision} /></p>
                <p className="mt-0.5 text-xs text-[var(--text-2)]">Ingreso <InvoiceDate value={invoice.fecha} /></p>
              </td>
              <td className="px-2 py-3">{typeLabel[invoice.tipo]}</td>
              <td className="px-2 py-3 text-right font-semibold tabular-nums [overflow-wrap:anywhere]">{currency.format(invoice.totalFactura)}</td>
              <td className="px-3 py-3"><InvoiceStatus invoice={invoice} /></td>
              <td className="py-1 pr-4 text-right">
                <InvoiceLink invoice={invoice} canReview={canReview} onOpen={onOpen} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export default function InvoiceHistory({ active, scope, revision, pending, onInvoiceChanged }: {
  active: boolean;
  scope: InvoiceScope;
  revision: number;
  pending: boolean;
  onInvoiceChanged: () => void;
}) {
  const id = useId();
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; value: HistoryResult } | null>(null);
  const [selected, setSelected] = useState<{ invoice: InvoiceRecord; trigger: HTMLButtonElement } | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const returnFocus = useRef<HTMLButtonElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const listPanel = useRef<HTMLDivElement>(null);
  const listScroll = useRef<HTMLDivElement>(null);
  const focusResults = useRef(false);
  const focusFeedback = useRef(false);
  const [form, setForm] = useState({ campoFecha: 'vencimiento', desde: '', hasta: '', numero: '', monto: '', proveedor: '' });
  const [applied, setApplied] = useState(form);
  const params = new URLSearchParams();
  if (filter) params.set('sucursal', filter);
  if (pending) params.set('pendientes', '1');
  if (page > 1) params.set('pagina', String(page));
  // applied entra en query, y query en key: el efecto de carga se vuelve a
  // disparar solo cuando cambian los filtros aplicados.
  if (applied.desde || applied.hasta) params.set('campoFecha', applied.campoFecha);
  if (applied.desde) params.set('desde', applied.desde);
  if (applied.hasta) params.set('hasta', applied.hasta);
  if (applied.numero) params.set('numero', applied.numero);
  if (applied.monto) params.set('monto', applied.monto);
  if (applied.proveedor) params.set('proveedor', applied.proveedor);
  const query = params.size > 0 ? '?' + params : '';
  const key = `${query}:${revision}:${retry}`;
  const current = result?.key === key ? result.value : undefined;
  let selectionNotice = '';
  if (selected && result && 'records' in result.value) {
    const latest = result.value.records.find((invoice) => invoice.id === selected.invoice.id);
    if (!latest) selectionNotice = 'Esta factura ya no aparece en el listado actual.';
    else if (latest.revision !== selected.invoice.revision) {
      selectionNotice = 'Esta factura cambió. Vuelve al listado para abrir la versión actual.';
    }
  }

  function changePage(next: number) {
    setPage(next);
    setConfirmation('');
    if (listScroll.current) listScroll.current.scrollTop = 0;
    if (listPanel.current) listPanel.current.scrollTop = 0;
  }

  function closeDetail() {
    returnFocus.current = selected?.trigger ?? null;
    setSelected(null);
  }

  function reload(message: string) {
    focusFeedback.current = true;
    setConfirmation(message);
    setSelected(null);
    onInvoiceChanged();
  }

  useEffect(() => {
    if (!active) focusFeedback.current = false;
    if (!active || selected) return;
    if (returnFocus.current) {
      const target = returnFocus.current.isConnected ? returnFocus.current : listScroll.current;
      target?.focus();
    }
    returnFocus.current = null;
    if (confirmation && focusFeedback.current) {
      focusFeedback.current = false;
      feedback.current?.focus();
    }
  }, [active, selected, confirmation]);

  useEffect(() => {
    if (!active) focusResults.current = false;
    if (current && focusResults.current) {
      focusResults.current = false;
      const focused = document.activeElement;
      if (!focused || focused === document.body || focused === listPanel.current?.closest('dialog')) {
        listScroll.current?.focus();
      }
    }
  }, [active, current]);

  useEffect(() => {
    if (!active) return;
    const request = new AbortController();
    const fallback = 'No se pudieron cargar las facturas.';

    async function load() {
      try {
        const response = await fetch(INVOICE_API_PATH + query, { signal: request.signal, cache: 'no-store' });
        const body: { facturas?: InvoiceRecord[]; hayMas?: boolean; message?: string } | null = await response.json().catch(() => null);
        if (request.signal.aborted) return;
        if (!response.ok || !Array.isArray(body?.facturas)) {
          setResult({ key, value: { error: body?.message || fallback } });
          return;
        }
        setResult({ key, value: { records: body.facturas, more: body.hayMas === true } });
      } catch {
        if (!request.signal.aborted) setResult({ key, value: { error: fallback } });
      }
    }

    void load();
    return () => request.abort();
  }, [active, key, query]);

  return (
    <>
      {selected && (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[var(--bg)]">
          {selectionNotice ? (
            <div className="space-y-3 p-4 sm:p-6">
              <p role="status" className="text-sm">{selectionNotice}</p>
              <button type="button" className={primaryButton} onClick={closeDetail}>Volver al listado</button>
            </div>
          ) : (
            <>
              {current && 'error' in current && <p role="alert" className={`${errorClass} m-4`}>
                No se pudo confirmar el estado de la factura. Vuelve al listado para reintentar.
              </p>}
              <InvoiceDetail key={selected.invoice.id} invoice={selected.invoice} scope={scope} close={closeDetail}
                checking={!current || 'error' in current}
                refresh={() => reload('Listado actualizado.')} onSuccess={reload} />
            </>
          )}
        </div>
      )}
      <div ref={listPanel} hidden={!!selected}
        className={selected ? undefined : 'flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain lg:overflow-hidden'}>
        <form
          aria-label="Filtros de facturas"
          className="grid shrink-0 grid-cols-2 items-end gap-x-2 gap-y-3 border-b border-[var(--border)] px-3 py-4 sm:flex sm:flex-wrap sm:gap-3 sm:px-6"
          onSubmit={(event) => {
            event.preventDefault();
            setApplied({ ...form, proveedor: form.proveedor.trim() });
            changePage(1);
          }}
        >
          {scope.role === 'admin' && (
            <div className="col-span-2 min-w-0">
              <label htmlFor={`${id}-branch`} className="mb-1 block text-[13px] font-semibold">Filtrar por sucursal</label>
              <select id={`${id}-branch`} className={controlClass} value={filter}
                onChange={(event) => { setFilter(event.target.value); changePage(1); }}>
                <option value="">Todas las sucursales</option>
                {RECORDS_BRANCHES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </select>
            </div>
          )}
          <div className="col-span-2 min-w-0 sm:w-56">
            <CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor" soloSugerencias
              onValueChange={(proveedor) => setForm((currentForm) => ({ ...currentForm, proveedor }))} />
          </div>
          <div className="col-span-2 min-w-0">
            <label htmlFor={`${id}-date-field`} className="mb-1 block text-[13px] font-semibold">Buscar por fecha de</label>
            <select id={`${id}-date-field`} className={controlClass} value={form.campoFecha}
              onChange={(event) => setForm({ ...form, campoFecha: event.target.value })}>
              <option value="vencimiento">Vencimiento</option>
              <option value="ingreso">Ingreso</option>
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor={`${id}-from`} className="mb-1 block text-[13px] font-semibold">Desde</label>
            <input id={`${id}-from`} type="date" className={controlClass} value={form.desde}
              onChange={(event) => setForm({ ...form, desde: event.target.value })} />
          </div>
          <div className="min-w-0">
            <label htmlFor={`${id}-to`} className="mb-1 block text-[13px] font-semibold">Hasta</label>
            <input id={`${id}-to`} type="date" className={controlClass} value={form.hasta}
              onChange={(event) => setForm({ ...form, hasta: event.target.value })} />
          </div>
          <div className="min-w-0 sm:w-32">
            <label htmlFor={`${id}-number`} className="mb-1 block text-[13px] font-semibold">N.º de factura</label>
            <input id={`${id}-number`} className={controlClass} maxLength={100} value={form.numero}
              onChange={(event) => setForm({ ...form, numero: event.target.value })} />
          </div>
          <div className="min-w-0 sm:w-32">
            <label htmlFor={`${id}-amount`} className="mb-1 block text-[13px] font-semibold">Monto exacto</label>
            <input id={`${id}-amount`} type="number" min={1} step={1} inputMode="numeric" className={controlClass}
              value={form.monto} onChange={(event) => setForm({ ...form, monto: event.target.value })} />
          </div>
          <button type="submit" className={`col-span-2 ${primaryButton}`}>
            Aplicar filtros
          </button>
        </form>
        {confirmation && <p ref={feedback} tabIndex={-1} role="status"
          className="shrink-0 border-b border-[var(--border)] bg-[var(--active-bg)] px-4 py-3 text-sm font-semibold text-[var(--brand-navy)] outline-none sm:px-6">{confirmation}</p>}
        <div ref={listScroll} role="region" aria-label="Resultados de facturas" tabIndex={-1}
          className="shrink-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--brand-navy)] lg:min-h-0 lg:flex-1 lg:overflow-auto lg:overscroll-contain">
          {!current && (
            <p role="status" className="flex items-center gap-2 px-4 py-6 text-sm text-[var(--text-2)] sm:px-6">
              <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" /> Cargando facturas…
            </p>
          )}
          {current && ('error' in current ? (
            <div className="flex flex-wrap items-center gap-3 px-4 py-4 sm:px-6">
              <p role="alert" className={errorClass}><AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{current.error}</p>
              <button type="button"
                className={`min-h-11 cursor-pointer rounded-xl border border-[var(--border-2)] px-3.5 text-[13px] font-semibold text-[var(--brand-navy)] hover:bg-[var(--hover)] ${focusClass}`}
                onClick={() => setRetry((previous) => previous + 1)}>
                Reintentar carga
              </button>
            </div>
          ) : current.records.length ? (
            <InvoiceList records={current.records} pending={pending} canReview={scope.role === 'admin'}
              onOpen={(invoice, trigger) => { setConfirmation(''); setSelected({ invoice, trigger }); }} />
          ) : (
            <div className="flex flex-col items-center gap-3 px-4 py-14 text-center sm:py-20">
              <span className="grid size-11 place-items-center rounded-xl bg-[var(--active-bg)] text-[var(--brand-navy)]">
                <FileSearch aria-hidden="true" className="size-5" />
              </span>
              <p role="status" className="text-sm font-semibold">
                {page > 1 ? 'Esta página no tiene facturas.'
                  : filter || applied.desde || applied.hasta || applied.numero || applied.monto || applied.proveedor
                    ? 'No hay facturas que coincidan con los filtros.'
                    : pending ? 'No hay solicitudes pendientes.' : 'Aún no hay facturas registradas.'}
              </p>
            </div>
          ))}
        </div>
        {current && 'records' in current && (page > 1 || current.more) && (
          <div className="shrink-0 border-t border-[var(--border)]">
            <InvoicePagination label="Páginas de facturas" page={page} more={current.more} change={(next) => {
              focusResults.current = true;
              changePage(next);
            }} />
          </div>
        )}
      </div>
    </>
  );
}
