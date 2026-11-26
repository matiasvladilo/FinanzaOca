import { AlertCircle, List, LoaderCircle } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { INVOICE_API_PATH, RECORDS_BRANCHES, type InvoiceRecord } from '@/lib/gestion-locales/invoice-contract';
import { branchLabel, controlClass, errorClass, focusClass, panelClass, type InvoiceScope } from './invoice-ui';

const currency = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' });
const typeLabel = { INGRESO: 'Ingreso', GASTO: 'Gasto' };
const statusLabel = { registrada: 'Registrada' };

type HistoryResult = { records: InvoiceRecord[] } | { error: string };

function InvoiceDate({ value }: { value: string }) {
  const [year, month, day] = value.split('-');
  return <time dateTime={value} className="whitespace-nowrap tabular-nums">{day}-{month}-{year}</time>;
}

function InvoiceStatus({ status }: { status: InvoiceRecord['estado'] }) {
  return (
    <span className="inline-block rounded-full border border-[var(--border-2)] px-2.5 py-0.5 text-xs font-semibold text-[var(--brand-navy)]">
      {statusLabel[status] ?? status}
    </span>
  );
}

function InvoiceList({ records }: { records: InvoiceRecord[] }) {
  return (
    <>
      <ul className="divide-y divide-[var(--border-2)] lg:hidden">
        {records.map((invoice) => (
          <li key={invoice.id} className="space-y-3 px-4 py-4 text-sm sm:px-5">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
              <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <p className="font-semibold">{invoice.proveedor}</p>
                <p className="mt-0.5 text-[var(--text-2)]">{invoice.numeroFactura ? `N.º ${invoice.numeroFactura}` : 'Sin número'}</p>
              </div>
              <p className="max-w-full text-right font-semibold tabular-nums [overflow-wrap:anywhere]">{currency.format(invoice.totalFactura)}</p>
            </div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[13px]">
              <div><dt className="text-[var(--text-2)]">Sucursal</dt><dd>{branchLabel(invoice.sucursal)}</dd></div>
              <div><dt className="text-[var(--text-2)]">Fecha de emisión</dt><dd><InvoiceDate value={invoice.fechaEmision} /></dd></div>
              <div><dt className="text-[var(--text-2)]">Tipo</dt><dd>{typeLabel[invoice.tipo]}</dd></div>
              <div><dt className="text-[var(--text-2)]">Fecha del registro</dt><dd><InvoiceDate value={invoice.fecha} /></dd></div>
            </dl>
            <InvoiceStatus status={invoice.estado} />
          </li>
        ))}
      </ul>
      <table className="hidden w-full table-fixed border-collapse text-left text-[13px] lg:table" aria-label="Facturas recientes">
        <thead className="bg-[var(--hover)] text-xs font-semibold text-[var(--text-2)]">
          <tr>
            <th scope="col" className="w-[26%] py-3 pl-5 pr-2">Proveedor o emisor</th>
            <th scope="col" className="w-[17%] px-2 py-3">Sucursal</th>
            <th scope="col" className="w-[16%] px-2 py-3">Emisión / registro</th>
            <th scope="col" className="w-[10%] px-2 py-3">Tipo</th>
            <th scope="col" className="w-[15%] px-2 py-3 text-right">Total (CLP)</th>
            <th scope="col" className="w-[16%] py-3 pl-2 pr-5 text-right">Estado</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border-2)]">
          {records.map((invoice) => (
            <tr key={invoice.id} className="align-top">
              <th scope="row" className="py-3 pl-5 pr-2 font-semibold [overflow-wrap:anywhere]">
                {invoice.proveedor}
                <span className="mt-0.5 block text-xs font-normal text-[var(--text-2)]">{invoice.numeroFactura ? `N.º ${invoice.numeroFactura}` : 'Sin número'}</span>
              </th>
              <td className="px-2 py-3 [overflow-wrap:anywhere]">{branchLabel(invoice.sucursal)}</td>
              <td className="px-2 py-3">
                <p><span className="sr-only">Emisión </span><InvoiceDate value={invoice.fechaEmision} /></p>
                <p className="mt-0.5 text-xs text-[var(--text-2)]">Registro <InvoiceDate value={invoice.fecha} /></p>
              </td>
              <td className="px-2 py-3">{typeLabel[invoice.tipo]}</td>
              <td className="px-2 py-3 text-right font-semibold tabular-nums [overflow-wrap:anywhere]">{currency.format(invoice.totalFactura)}</td>
              <td className="py-3 pl-2 pr-5 text-right"><InvoiceStatus status={invoice.estado} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export default function InvoiceHistory({ scope, revision }: { scope: InvoiceScope; revision: number }) {
  const [filter, setFilter] = useState('');
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; value: HistoryResult } | null>(null);
  const query = filter ? `?sucursal=${encodeURIComponent(filter)}` : '';
  const key = `${query}:${revision}:${retry}`;
  const current = result?.key === key ? result.value : undefined;

  useEffect(() => {
    const request = new AbortController();
    const fallback = 'No se pudieron cargar las facturas.';

    async function load() {
      try {
        const response = await fetch(INVOICE_API_PATH + query, { signal: request.signal, cache: 'no-store' });
        const body: { facturas?: InvoiceRecord[]; message?: string } | null = await response.json().catch(() => null);
        if (request.signal.aborted) return;
        if (!response.ok || !Array.isArray(body?.facturas)) {
          setResult({ key, value: { error: body?.message || fallback } });
          return;
        }
        setResult({ key, value: { records: body.facturas.slice(0, 50) } });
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
            <p className="mt-0.5 text-[13px] text-[var(--text-2)]">Últimos 50 registros</p>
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
                setResult(null);
              }}
            >
              <option value="">Todas las sucursales</option>
              {RECORDS_BRANCHES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
        )}
      </div>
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
        <InvoiceList records={current.records} />
      ) : (
        <p role="status" className="px-4 py-6 text-sm text-[var(--text-2)] sm:px-5">Aún no hay facturas registradas.</p>
      ))}
    </section>
  );
}
