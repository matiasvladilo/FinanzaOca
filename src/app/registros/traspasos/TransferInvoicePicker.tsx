import React, { useRef, useState } from 'react';
import type { InvoiceRecord, RecordsBranch } from '@/lib/gestion-locales/invoice-contract';
import { Field, type FieldErrors } from '../facturas/InvoiceFields';
import InvoicePagination from '../facturas/InvoicePagination';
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
  const [page, setPage] = useState(1);
  const { result, reload } = useTransferPage('facturas', `facturasOrigen=${origin}`, page);

  return (
    <div ref={group} tabIndex={-1} role="group" aria-label="Facturas del local de origen" className="min-w-0 rounded-xl border border-[var(--border-2)] p-3">
      {!result && <TransferLoading>Cargando facturas del origen…</TransferLoading>}
      {result?.kind === 'error' && <TransferLoadError message={result.message} reload={reload} />}
      {result?.kind === 'ready' && (
        <>
          {(result.rows.length > 0 || selected) ? (
            <Field name="facturaId" label="Factura vinculada" required errors={errors} selection={{
              value: selected?.id ?? '',
              onChange: (event) => select(result.rows.find(({ id }) => id === event.target.value) ?? null),
            }}>
              <option value="">Elige una factura de gasto</option>
              {selected && !result.rows.some(({ id }) => id === selected.id) && (
                <option value={selected.id}>{invoiceLabel(selected)} (seleccionada)</option>
              )}
              {result.rows.map((invoice) => <option key={invoice.id} value={invoice.id}>{invoiceLabel(invoice)}</option>)}
            </Field>
          ) : (
            <p className="text-sm text-[var(--text-2)]">
              {page === 1 ? 'No hay facturas de gasto registradas en este origen.' : 'No hay facturas en esta página.'}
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
