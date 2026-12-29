import React, { useId, useRef, useState } from 'react';
import type { InvoiceRecord, RecordsBranch } from '@/lib/gestion-locales/invoice-contract';
import { INVOICE_TEXT_LIMITS } from '@/lib/gestion-locales/invoice-input';
import type { FieldErrors } from '../facturas/InvoiceFields';
import InvoicePagination from '../facturas/InvoicePagination';
import { controlClass, secondaryButton } from '../facturas/invoice-ui';
import { calendarDate, currency, TransferLoading, TransferLoadError, useTransferPage } from './transfer-ui';

function invoiceLabel(invoice: InvoiceRecord) {
  return [
    invoice.proveedor,
    invoice.numeroFactura ? `N.º ${invoice.numeroFactura}` : 'Sin número',
    calendarDate(invoice.fechaEmision),
    currency.format(invoice.totalFactura),
  ].join(' · ');
}

export default function TransferInvoicePicker({ origin, selected, select, errors }: {
  origin: RecordsBranch;
  selected: InvoiceRecord | null;
  select: (invoice: InvoiceRecord | null) => void;
  errors?: FieldErrors;
}) {
  const group = useRef<HTMLDivElement>(null);
  const inputId = useId();
  const [number, setNumber] = useState('');
  const [search, setSearch] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const query = search === null ? null : new URLSearchParams({
    facturasOrigen: origin, ...(search ? { numero: search } : {}),
  }).toString();
  const { result, reload } = useTransferPage('facturas', query, page);
  const error = errors?.facturaId;

  function runSearch(folio: string) {
    setSearch(folio);
    setPage(1);
    if (search === folio && page === 1) reload();
  }

  return (
    <div ref={group} tabIndex={-1} role="group" aria-label="Facturas del local de origen" className="min-w-0 space-y-3 rounded-xl border border-[var(--border-2)] p-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 basis-48">
          <label htmlFor={inputId} className="mb-1.5 block text-[13px] font-semibold">Número de factura</label>
          <input id={inputId} type="search" className={controlClass} value={number} autoComplete="off"
            maxLength={INVOICE_TEXT_LIMITS.numeroFactura} aria-invalid={Boolean(error) || undefined}
            aria-describedby={error ? `${inputId}-error` : undefined}
            onChange={(event) => setNumber(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              if (number.trim()) runSearch(number.trim());
            }} />
        </div>
        <button type="button" className={secondaryButton} disabled={!number.trim()} onClick={() => runSearch(number.trim())}>
          Buscar factura
        </button>
        <button type="button" className={secondaryButton} onClick={() => { setNumber(''); runSearch(''); }}>
          Ver todas
        </button>
      </div>
      {error && <p id={`${inputId}-error`} className="text-[13px] text-[var(--risk-text)]">{error}</p>}
      {selected && <p role="status" className="text-sm font-semibold text-[var(--brand-navy)]">Factura vinculada: {invoiceLabel(selected)}</p>}
      {query !== null && !result && <TransferLoading>Buscando facturas del origen…</TransferLoading>}
      {result?.kind === 'error' && <TransferLoadError message={result.message} reload={reload} />}
      {result?.kind === 'ready' && (
        <>
          {result.rows.length > 0 ? (
            <ul aria-label="Resultados de facturas" className="max-h-64 space-y-1 overflow-y-auto">
              {result.rows.map((invoice) => (
                <li key={invoice.id}>
                  <button type="button" aria-pressed={selected?.id === invoice.id} onClick={() => select(invoice)}
                    className={`${secondaryButton} w-full text-left aria-pressed:bg-[var(--active-bg)]`}>
                    {invoiceLabel(invoice)}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[var(--text-2)]">
              {search ? `No se encontraron facturas con el folio «${search}».` : 'No hay facturas de gasto en esta página.'}
            </p>
          )}
          <InvoicePagination label="Páginas de facturas de origen" page={page} more={result.more} change={(next) => {
            setPage(next);
            group.current?.focus();
          }} />
        </>
      )}
    </div>
  );
}
