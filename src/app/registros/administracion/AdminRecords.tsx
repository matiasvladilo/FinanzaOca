import Link from 'next/link';
import { ArrowRight, CheckCircle2, ChevronRight, Circle, History, LoaderCircle } from 'lucide-react';
import React, { type ReactNode } from 'react';
import type { AdminRow, AdminView } from '@/lib/gestion-locales/admin-contract';
import { cashStateLabel } from '../cierre-caja/cash-ui';
import { branchLabel, focusClass } from '../facturas/invoice-ui';
import { statusLabel } from '../merma/merma-ui';
import { calendarDate, currency, timestamp, TransferStatus } from '../traspasos/transfer-ui';

export const adminViewLabel: Record<AdminView, string> = {
  'por-revisar': 'Por revisar',
  facturas: 'Facturas',
  'cierre-caja': 'Cierres de caja',
  merma: 'Merma',
  traspasos: 'Traspasos financieros',
};

const dateColumn: Record<AdminView, string> = {
  'por-revisar': 'Fecha de solicitud', facturas: 'Vencimiento / ingreso', 'cierre-caja': 'Fecha de cierre',
  merma: 'Fecha de merma', traspasos: 'Fecha de imputación',
};
const detailColumn: Record<AdminView, string> = {
  'por-revisar': 'Solicitud', facturas: 'Estado', 'cierre-caja': 'Estado', merma: 'Estado', traspasos: 'Estado',
};
const requestLabels = { correccion: 'Corrección pendiente', anulacion: 'Anulación pendiente' };

function DateText({ value, withTime = false }: { value?: string; withTime?: boolean }) {
  if (!value) return 'Sin fecha';
  return <time dateTime={value} className="tabular-nums">{withTime ? timestamp.format(new Date(value)) : calendarDate(value)}</time>;
}

export function recordSummary(row: AdminRow) {
  switch (row.modulo) {
    case 'facturas':
      return {
        title: row.registro.proveedor,
        subtitle: [
          row.registro.numeroFactura ? `N.º ${row.registro.numeroFactura}` : 'Sin número',
          row.registro.numeroCheque && `Cheque ${row.registro.numeroCheque}`,
        ].filter(Boolean).join(' · '),
        branch: branchLabel(row.registro.sucursal), date: row.registro.fechaEmision, amount: row.registro.totalFactura,
      };
    case 'cierre-caja':
      return {
        title: 'Cierre de caja', subtitle: row.registro.responsable,
        branch: branchLabel(row.registro.sucursal), date: row.registro.fecha, amount: row.registro.totalVentas,
      };
    case 'merma':
      return {
        title: row.registro.producto, subtitle: row.registro.tipo,
        branch: branchLabel(row.registro.sucursal), date: row.registro.fecha, amount: row.registro.monto,
      };
    case 'traspasos':
      return {
        title: row.registro.tipo === 'factura' ? 'Traspaso asociado a factura' : 'Traspaso interno',
        branch: <>{branchLabel(row.registro.origen)} <ArrowRight aria-label="a" className="inline size-3.5" /> {branchLabel(row.registro.destino)}</>,
        date: row.registro.fechaImputacion, amount: row.registro.monto,
      };
  }
}

export function RecordHistory({ row }: { row: AdminRow }) {
  const { title } = recordSummary(row);
  const params = new URLSearchParams({ modulo: row.modulo, registro: row.registro.id });
  return (
    <Link href={'/registros/historial?' + params} prefetch={false} aria-label={`Historial de ${title}`}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-[13px] font-semibold text-[var(--brand-navy)] hover:bg-[var(--hover)] hover:underline ${focusClass}`}>
      <History aria-hidden="true" className="size-4 shrink-0" /> Historial
    </Link>
  );
}

function RecordStatus({ row }: { row: AdminRow }) {
  if (row.modulo === 'traspasos') return <TransferStatus estado={row.registro.estado} />;
  const { estado, solicitud } = row.registro;
  const colors = solicitud ? 'border-transparent bg-[var(--active-bg)] text-[var(--active-text)]'
    : estado === 'anulada' ? 'border-[var(--risk-border)] text-[var(--risk-text)]'
      : 'border-[var(--border-2)] text-[var(--text-2)]';
  const label = row.modulo === 'cierre-caja' ? cashStateLabel[estado] : statusLabel[estado];
  return <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${colors}`}>{solicitud ? requestLabels[solicitud] : label}</span>;
}

export function isConsolidated(row: AdminRow) {
  return row.modulo === 'facturas' && Boolean(row.registro.consolidadaEn);
}

/** Botón tipo ticket: marca la factura como ya cruzada contra el banco. */
function ConsolidateButton({ row, busy, onToggle }: { row: AdminRow; busy: boolean; onToggle: (row: AdminRow) => void }) {
  const done = isConsolidated(row);
  const { title } = recordSummary(row);
  const Icon = busy ? LoaderCircle : done ? CheckCircle2 : Circle;
  return (
    <button type="button" aria-pressed={done} disabled={busy} onClick={() => onToggle(row)}
      aria-label={done ? `Consolidada ${title}. Quitar consolidación` : `Consolidar ${title}`}
      title={done ? 'Quitar la consolidación bancaria' : 'Marcar como consolidada con el banco'}
      className={`inline-flex min-h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-[13px] font-semibold disabled:cursor-wait disabled:opacity-60 ${focusClass} ${done
        ? 'text-emerald-700 hover:bg-emerald-100' : 'text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-emerald-700'}`}>
      <Icon aria-hidden="true" className={`size-4 shrink-0 ${busy ? 'animate-spin motion-reduce:animate-none' : ''}`} />
      {done ? 'Consolidada' : 'Consolidar'}
    </button>
  );
}

function Cell({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return (
    <td role="cell" className={`min-w-0 wrap-anywhere lg:px-3 lg:py-3 ${className}`}>
      <span aria-hidden="true" className="block text-xs font-semibold text-[var(--text-2)] lg:hidden">{label}</span>
      {children}
    </td>
  );
}

function RecordRows({ rows, view, onOpen, onConsolidate, consolidating = null }: {
  rows: AdminRow[];
  view: AdminView;
  onOpen: (row: AdminRow, trigger: HTMLButtonElement) => void;
  /** Solo en la vista de facturas: alterna la consolidación bancaria. */
  onConsolidate?: (row: AdminRow) => void;
  /** Id de la factura cuya consolidación se está guardando. */
  consolidating?: string | null;
}) {
  const review = view === 'por-revisar';
  const action = review ? 'Revisar' : 'Ver detalle';
  const branchColumn = view === 'traspasos' ? 'Origen y destino' : 'Sucursal';
  const headings = ['Registro', branchColumn, dateColumn[view], 'Monto (CLP)', detailColumn[view], 'Acciones'];
  return (
    <table role="table" aria-label={adminViewLabel[view]} className="w-full text-left text-[13px] max-lg:block">
      <thead role="rowgroup" className="bg-[var(--hover)] text-xs text-[var(--text-2)] max-lg:sr-only">
        <tr role="row">
          {headings.map((heading, index) => (
            <th role="columnheader" key={heading} scope="col" className={`px-3 py-3 first:pl-5 last:pr-5 ${index === 3 || index === 5 ? 'text-right' : ''}`}>
              {heading}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup" className="max-lg:block max-lg:space-y-3 max-lg:bg-[var(--bg)] max-lg:p-3 lg:divide-y lg:divide-[var(--border)]">
        {rows.map((row) => {
          const { title, subtitle, branch, date, amount } = recordSummary(row);
          const consolidated = !review && isConsolidated(row);
          return (
            <tr role="row" key={`${row.modulo}-${row.registro.id}`} data-consolidada={consolidated || undefined}
              className={`max-lg:grid max-lg:grid-cols-2 max-lg:gap-x-3 max-lg:gap-y-2.5 max-lg:rounded-xl max-lg:border max-lg:p-3 ${consolidated
                ? 'bg-emerald-50 max-lg:border-emerald-300 lg:shadow-[inset_4px_0_0_#10b981] lg:hover:bg-emerald-100 lg:focus-within:bg-emerald-100'
                : 'max-lg:border-[var(--border)] max-lg:bg-[var(--card)] lg:hover:bg-[var(--hover)] lg:focus-within:bg-[var(--hover)]'}`}>
              <th role="rowheader" scope="row" className="min-w-0 text-left wrap-anywhere max-lg:col-span-2 lg:px-3 lg:py-3 lg:pl-5">
                {title}
                {(review || subtitle) && <span className="block text-xs font-normal text-[var(--text-2)]">
                  {[review && adminViewLabel[row.modulo], subtitle].filter(Boolean).join(' · ')}
                </span>}
              </th>
              <Cell label={branchColumn}>{branch}</Cell>
              <Cell label={dateColumn[view]}>
                <DateText value={review ? row.solicitadoEn : date} withTime={review} />
                {!review && row.modulo === 'facturas' && (
                  <span className="block text-xs text-[var(--text-2)]">Ingreso <DateText value={row.registro.fecha} /></span>
                )}
              </Cell>
              <Cell label="Monto" className="font-semibold tabular-nums lg:text-right">{currency.format(amount)}</Cell>
              <Cell label={detailColumn[view]} className={review ? 'max-lg:col-span-2 lg:max-w-68' : ''}>
                <RecordStatus row={row} />
                {review && row.motivo && <p className="mt-1 whitespace-pre-wrap">{row.motivo}</p>}
                {review && row.solicitadoPor && <p className="mt-0.5 text-xs text-[var(--text-2)]">{row.solicitadoPor}</p>}
                {consolidated && row.modulo === 'facturas' && row.registro.consolidadaEn && (
                  <p className="mt-1 text-xs text-emerald-800">
                    Consolidada <DateText value={row.registro.consolidadaEn} withTime />
                    {row.registro.consolidadaPor && <> · {row.registro.consolidadaPor}</>}
                  </p>
                )}
              </Cell>
              <td role="cell" className="max-lg:col-span-2 max-lg:border-t max-lg:border-[var(--border)] lg:px-3 lg:pr-4">
                <div className="flex flex-wrap items-center justify-between gap-x-1 lg:justify-end">
                  {!review && row.modulo === 'facturas' && onConsolidate && (
                    <ConsolidateButton row={row} busy={consolidating === row.registro.id} onToggle={onConsolidate} />
                  )}
                  <RecordHistory row={row} />
                  <button type="button" aria-label={`${action} ${title}`} onClick={(event) => onOpen(row, event.currentTarget)}
                    className={`inline-flex min-h-11 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[13px] font-semibold text-[var(--brand-navy)] hover:bg-[var(--active-bg)] ${focusClass}`}>
                    {action} <ChevronRight aria-hidden="true" className="size-4" />
                  </button>
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default RecordRows;
