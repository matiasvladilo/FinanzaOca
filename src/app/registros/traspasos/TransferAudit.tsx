import { ChevronDown } from 'lucide-react';
import React, { useRef, useState } from 'react';
import type { TransferEvent, TransferSnapshot } from '@/lib/gestion-locales/transfer-contract';
import InvoicePagination from '../facturas/InvoicePagination';
import { branchLabel, focusClass } from '../facturas/invoice-ui';
import {
  calendarDate, currency, timestamp, TransferLoading, TransferLoadError, TransferStatus, typeLabel, useTransferPage,
} from './transfer-ui';

const eventLabels: Record<TransferEvent['tipo'], string> = {
  created: 'Traspaso registrado',
  confirmar: 'Traspaso confirmado',
  observar: 'Traspaso observado',
  reactivar: 'Traspaso reactivado',
  cancelar: 'Traspaso cancelado',
};

function Snapshot({ label, snapshot }: { label: string; snapshot: TransferSnapshot }) {
  return (
    <div className="min-w-0 rounded-xl border border-[var(--border-2)] p-3 text-[13px]">
      <p className="mb-2 font-semibold text-[var(--text-2)]">{label} · Revisión {snapshot.revision}</p>
      <dl className="space-y-1 wrap-anywhere">
        <div><dt className="sr-only">Estado</dt><dd><TransferStatus estado={snapshot.estado} /></dd></div>
        <div><dt className="sr-only">Tipo</dt><dd>{typeLabel[snapshot.tipo]}</dd></div>
        <div><dt className="inline font-semibold">Origen </dt><dd className="inline">{branchLabel(snapshot.origen)}</dd></div>
        <div><dt className="inline font-semibold">Destino </dt><dd className="inline">{branchLabel(snapshot.destino)}</dd></div>
        <div><dt className="inline font-semibold">Monto </dt><dd className="inline">{currency.format(snapshot.monto)}</dd></div>
        <div><dt className="inline font-semibold">Imputación </dt><dd className="inline">{calendarDate(snapshot.fechaImputacion)}</dd></div>
        {snapshot.facturaId && <div><dt className="inline font-semibold">Factura </dt><dd className="inline">{snapshot.facturaId}</dd></div>}
        {snapshot.observacion && <div><dt className="inline font-semibold">Observación </dt><dd className="inline">{snapshot.observacion}</dd></div>}
      </dl>
    </div>
  );
}

export default function TransferAudit({ id }: { id: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [page, setPage] = useState(1);
  const { result, reload } = useTransferPage('eventos', `traspaso=${id}`, page);

  return (
    <section aria-label="Auditoría del traspaso" className="space-y-2 border-t border-[var(--border-2)] pt-4">
      <h4 ref={heading} tabIndex={-1} className="text-sm font-bold">Auditoría</h4>
      {!result && <TransferLoading>Cargando auditoría…</TransferLoading>}
      {result?.kind === 'error' && <TransferLoadError message={result.message} reload={reload} />}
      {result?.kind === 'ready' && (
        <>
          {result.rows.length === 0 && <p className="text-[13px] text-[var(--text-2)]">No hay eventos en esta página.</p>}
          <ol className="space-y-2">
            {result.rows.map((event) => (
              <li key={event.id} className="min-w-0 rounded-xl border border-[var(--border-2)] bg-[var(--card)] px-3 py-2.5 text-[13px] wrap-anywhere">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <p className="font-semibold">{eventLabels[event.tipo]}</p>
                  <time dateTime={event.creadoEn} className="text-[var(--text-2)]">{timestamp.format(new Date(event.creadoEn))}</time>
                </div>
                <p className="mt-0.5 text-[var(--text-2)]">{event.actor}</p>
                {event.motivo && <p className="mt-1 whitespace-pre-wrap">{event.motivo}</p>}
                {event.autorizacionPeriodo && <p className="mt-1 font-semibold text-[var(--brand-navy)]">Ajuste autorizado en período cerrado</p>}
                <details className="group mt-2">
                  <summary className={`flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg text-[var(--brand-navy)] hover:underline [&::-webkit-details-marker]:hidden ${focusClass}`}>
                    Ver valores de la revisión <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
                  </summary>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {event.anterior && <Snapshot label="Antes" snapshot={event.anterior} />}
                    <Snapshot label={event.anterior ? 'Después' : 'Registro inicial'} snapshot={event.actual} />
                  </div>
                </details>
              </li>
            ))}
          </ol>
          <InvoicePagination label="Páginas de auditoría" page={page} more={result.more} change={(next) => {
            setPage(next);
            heading.current?.focus();
          }} />
        </>
      )}
    </section>
  );
}
