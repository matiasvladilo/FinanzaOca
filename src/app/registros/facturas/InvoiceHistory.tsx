import { AlertCircle, List, LoaderCircle } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { INVOICE_API_PATH, RECORDS_BRANCHES, type InvoiceRecord } from '@/lib/gestion-locales/invoice-contract';
import InvoiceDetail from './InvoiceDetail';
import InvoicePagination from './InvoicePagination';
import { branchLabel, controlClass, errorClass, focusClass, panelClass, type InvoiceScope } from './invoice-ui';

const currency = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' });
const typeLabel = { INGRESO: 'Ingreso', GASTO: 'Gasto' };
const statusLabel = { registrada: 'Registrada', anulada: 'Anulada' };

type HistoryResult = { records: InvoiceRecord[]; more: boolean } | { error: string };

function InvoiceDate({ value }: { value: string }) {
  const [year, month, day] = value.split('-');
  return <time dateTime={value} className="whitespace-nowrap tabular-nums">{day}-{month}-{year}</time>;
}

function InvoiceStatus({ status }: { status: InvoiceRecord['estado'] }) {
  const colors = status === 'anulada' ? 'border-[var(--risk-border)] text-[var(--risk-text)]' : 'border-[var(--border-2)] text-[var(--brand-navy)]';
  return (
    <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${colors}`}>
      {statusLabel[status]}
    </span>
  );
}

function InvoiceLink({ invoice, onOpen, active }: { invoice: InvoiceRecord; onOpen: (invoice: InvoiceRecord, trigger: HTMLButtonElement) => void; active: boolean }) {
  return (
    <button type="button" aria-label={`Ver factura de ${invoice.proveedor}`} aria-expanded={active}
      onClick={(event) => onOpen(invoice, event.currentTarget)}
      className={`min-h-8 max-w-full rounded text-left font-semibold text-[var(--brand-navy)] underline-offset-2 hover:underline [overflow-wrap:anywhere] ${focusClass}`}>
      {invoice.proveedor}
    </button>
  );
}

function InvoiceList({ records, active, onOpen }: { records: InvoiceRecord[]; active?: string; onOpen: (invoice: InvoiceRecord, trigger: HTMLButtonElement) => void }) {
  return (
    <>
      <ul className="divide-y divide-[var(--border-2)] lg:hidden">
        {records.map((invoice) => (
          <li key={invoice.id} className="space-y-3 px-4 py-4 text-sm sm:px-5">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
              <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <InvoiceLink invoice={invoice} active={active === invoice.id} onOpen={onOpen} />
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
            <div className="flex flex-wrap items-center gap-2">
              <InvoiceStatus status={invoice.estado} />
              {invoice.solicitud && <span className="text-xs font-semibold text-[var(--brand-navy)]">Solicitud pendiente</span>}
            </div>
          </li>
        ))}
      </ul>
      <table className="hidden w-full table-fixed border-collapse text-left text-[13px] lg:table" aria-label="Facturas recientes">
        <thead className="bg-[var(--hover)] text-xs font-semibold text-[var(--text-2)]">
          <tr>
            <th scope="col" className="w-[26%] py-3 pl-5 pr-2">Proveedor o emisor</th>
            <th scope="col" className="w-[17%] px-2 py-3">Sucursal</th>
            <th scope="col" className="w-[16%] px-2 py-3">Vencimiento / ingreso</th>
            <th scope="col" className="w-[10%] px-2 py-3">Tipo</th>
            <th scope="col" className="w-[15%] px-2 py-3 text-right">Total (CLP)</th>
            <th scope="col" className="w-[16%] py-3 pl-2 pr-5 text-right">Estado</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border-2)]">
          {records.map((invoice) => (
            <tr key={invoice.id} className="align-top">
              <th scope="row" className="py-3 pl-5 pr-2 font-semibold [overflow-wrap:anywhere]">
                <InvoiceLink invoice={invoice} active={active === invoice.id} onOpen={onOpen} />
                <span className="mt-0.5 block text-xs font-normal text-[var(--text-2)]">{invoice.numeroFactura ? `N.º ${invoice.numeroFactura}` : 'Sin número'}</span>
              </th>
              <td className="px-2 py-3 [overflow-wrap:anywhere]">{branchLabel(invoice.sucursal)}</td>
              <td className="px-2 py-3">
                <p><span className="sr-only">Vencimiento </span><InvoiceDate value={invoice.fechaEmision} /></p>
                <p className="mt-0.5 text-xs text-[var(--text-2)]">Ingreso <InvoiceDate value={invoice.fecha} /></p>
              </td>
              <td className="px-2 py-3">{typeLabel[invoice.tipo]}</td>
              <td className="px-2 py-3 text-right font-semibold tabular-nums [overflow-wrap:anywhere]">{currency.format(invoice.totalFactura)}</td>
              <td className="py-3 pl-2 pr-5 text-right">
                <InvoiceStatus status={invoice.estado} />
                {invoice.solicitud && <p className="mt-1 text-xs font-semibold text-[var(--brand-navy)]">Solicitud pendiente</p>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export default function InvoiceHistory({ scope, revision }: { scope: InvoiceScope; revision: number }) {
  const [filter, setFilter] = useState('');
  const [pending, setPending] = useState(false);
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; value: HistoryResult } | null>(null);
  const [selected, setSelected] = useState<{ invoice: InvoiceRecord; trigger: HTMLButtonElement } | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [form, setForm] = useState({ campoFecha: 'vencimiento', desde: '', hasta: '', numero: '', monto: '' });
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
  const query = params.size > 0 ? '?' + params : '';
  const key = `${query}:${revision}:${retry}`;
  const current = result?.key === key ? result.value : undefined;

  function closeDetail() {
    selected?.trigger.focus();
    setSelected(null);
  }

  function reload() {
    setSelected(null);
    setRetry((previous) => previous + 1);
  }

  useEffect(() => {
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
  }, [key, query]);

  return (
    <section aria-labelledby="invoice-history-title" className={panelClass}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-2)] px-4 py-4 sm:px-5">
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[var(--active-bg)] text-[var(--brand-navy)]">
            <List aria-hidden="true" className="size-[18px]" />
          </span>
          <div>
            <h2 id="invoice-history-title" className="text-[15px] font-bold">Facturas recientes</h2>
            <p className="mt-0.5 text-[13px] text-[var(--text-2)]">Ordenadas por fecha de emisión</p>
          </div>
        </div>
        {scope.role === 'admin' && (
          <div className="w-full sm:w-auto sm:min-w-48">
            <label htmlFor="invoice-branch-filter" className="mb-1 block text-[13px] font-semibold">Filtrar por sucursal</label>
            <select
              id="invoice-branch-filter"
              className={controlClass}
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value);
                  setPage(1);
                setResult(null);
                setSelected(null);
                setConfirmation('');
              }}
            >
              <option value="">Todas las sucursales</option>
              {RECORDS_BRANCHES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
        )}
        <label className="flex min-h-11 items-center gap-2 text-[13px] font-semibold">
          <input type="checkbox" className="size-4 shrink-0 accent-[var(--brand-navy)]" checked={pending}
            onChange={(event) => {
              setPending(event.target.checked);
              setPage(1);
              setSelected(null);
              setConfirmation('');
            }} />
          Solo solicitudes pendientes
        </label>
        <form
          className="flex w-full flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            setApplied(form);
            setPage(1);
            setResult(null);
            setSelected(null);
            setConfirmation('');
          }}
        >
          <div>
            <label htmlFor="invoice-date-field" className="mb-1 block text-[13px] font-semibold">Buscar por fecha de</label>
            <select id="invoice-date-field" className={controlClass} value={form.campoFecha}
              onChange={(event) => setForm({ ...form, campoFecha: event.target.value })}>
              <option value="vencimiento">Vencimiento</option>
              <option value="ingreso">Ingreso</option>
            </select>
          </div>
          <div>
            <label htmlFor="invoice-desde" className="mb-1 block text-[13px] font-semibold">Desde</label>
            <input id="invoice-desde" type="date" className={controlClass} value={form.desde}
              onChange={(event) => setForm({ ...form, desde: event.target.value })} />
          </div>
          <div>
            <label htmlFor="invoice-hasta" className="mb-1 block text-[13px] font-semibold">Hasta</label>
            <input id="invoice-hasta" type="date" className={controlClass} value={form.hasta}
              onChange={(event) => setForm({ ...form, hasta: event.target.value })} />
          </div>
          <div>
            <label htmlFor="invoice-numero" className="mb-1 block text-[13px] font-semibold">N.º de factura</label>
            <input id="invoice-numero" className={controlClass} maxLength={100} value={form.numero}
              onChange={(event) => setForm({ ...form, numero: event.target.value })} />
          </div>
          <div>
            <label htmlFor="invoice-monto" className="mb-1 block text-[13px] font-semibold">Monto exacto</label>
            <input id="invoice-monto" type="number" min={1} step={1} inputMode="numeric" className={controlClass}
              value={form.monto} onChange={(event) => setForm({ ...form, monto: event.target.value })} />
          </div>
          <button type="submit"
            className={`min-h-11 cursor-pointer rounded-xl bg-[var(--brand-navy)] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--brand-navy-dark)] ${focusClass}`}>
            Aplicar filtros
          </button>
        </form>
      </div>
      {confirmation && <p role="status" className="px-4 py-3 text-sm font-semibold text-[var(--brand-navy)] sm:px-5">{confirmation}</p>}
      {selected && (
        <InvoiceDetail key={selected.invoice.id} invoice={selected.invoice} scope={scope} close={closeDetail}
          refresh={reload} onSuccess={(message) => { setConfirmation(message); reload(); }} />
      )}
      {!current && (
        <p role="status" className="flex items-center gap-2 px-4 py-6 text-sm text-[var(--text-2)] sm:px-5">
          <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" /> Cargando facturas…
        </p>
      )}
      {current && ('error' in current ? (
        <div className="flex flex-wrap items-center gap-3 px-4 py-4 sm:px-5">
          <p role="alert" className={errorClass}><AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{current.error}</p>
          <button
            type="button"
            className={`min-h-11 cursor-pointer rounded-xl border border-[var(--border-2)] px-3.5 text-[13px] font-semibold text-[var(--brand-navy)] hover:bg-[var(--hover)] ${focusClass}`}
            onClick={() => setRetry((previous) => previous + 1)}
          >
            Reintentar carga
          </button>
        </div>
      ) : current.records.length ? (
        <InvoiceList records={current.records} active={selected?.invoice.id} onOpen={(invoice, trigger) => {
          if (selected?.invoice.id === invoice.id) closeDetail();
          else { setConfirmation(''); setSelected({ invoice, trigger }); }
        }} />
      ) : (
        <p role="status" className="px-4 py-6 text-sm text-[var(--text-2)] sm:px-5">
          {page > 1 ? 'Esta página no tiene facturas.' : pending ? 'No hay solicitudes pendientes.' : 'Aún no hay facturas registradas.'}
        </p>
      ))}
      {current && 'records' in current && (
        <InvoicePagination label="Páginas de facturas" page={page} more={current.more} change={(next) => {
          setPage(next);
          setSelected(null);
          setConfirmation('');
        }} />
      )}
    </section>
  );
}
