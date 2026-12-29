import { ArrowRight, ChevronDown, List } from 'lucide-react';
import React, { useRef, useState } from 'react';
import { RECORDS_BRANCHES } from '@/lib/gestion-locales/invoice-contract';
import InvoicePagination from '../facturas/InvoicePagination';
import { branchLabel, controlClass, panelClass, secondaryButton, type InvoiceScope } from '../facturas/invoice-ui';
import TransferDetail from './TransferDetail';
import {
  calendarDate, currency, TransferLoading, TransferLoadError, TransferStatus, typeLabel, useTransferPage,
} from './transfer-ui';

export default function TransferHistory({ scope, revision, onChanged }: {
  scope: InvoiceScope;
  revision: number;
  onChanged: () => void;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [filter, setFilter] = useState('');
  const [pendingOnly, setPendingOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState<{ id: string; trigger: HTMLButtonElement; revision: number }>();
  const selected = selection?.revision === revision ? selection : undefined;
  const [confirmation, setConfirmation] = useState('');
  const query = pendingOnly ? 'porAceptar=1' : filter ? `sucursal=${filter}` : '';
  const { result, reload } = useTransferPage('traspasos', query, page, revision);

  function changeView(pending: boolean) {
    if (pending === pendingOnly) return;
    setPendingOnly(pending);
    setPage(1);
    setSelection(undefined);
    setConfirmation('');
  }

  function closeDetail() {
    selected?.trigger.focus();
    setSelection(undefined);
  }

  function closeAndFocusHistory() {
    setSelection(undefined);
    titleRef.current?.focus();
  }

  return (
    <section aria-labelledby="transfer-history-title" className={panelClass}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-2)] px-4 py-4 sm:px-5">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[var(--active-bg)] text-[var(--brand-navy)]">
            <List aria-hidden="true" className="size-[18px]" />
          </span>
          <div>
            <h2 id="transfer-history-title" ref={titleRef} tabIndex={-1} className="text-[15px] font-bold">Historial de traspasos</h2>
            {scope.role === 'local' && (
              <p className="mt-0.5 text-[13px] text-[var(--text-2)]">Enviados y recibidos por {branchLabel(scope.branch)}</p>
            )}
          </div>
        </div>
        {scope.role === 'local' && (
          <div role="group" aria-label="Vista de traspasos" className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={!pendingOnly} onClick={() => changeView(false)}
              className={`${secondaryButton} aria-pressed:bg-[var(--active-bg)]`}>Todos</button>
            <button type="button" aria-pressed={pendingOnly} onClick={() => changeView(true)}
              className={`${secondaryButton} aria-pressed:bg-[var(--active-bg)]`}>Por aceptar</button>
          </div>
        )}
        {scope.role === 'admin' && (
          <div className="w-full sm:w-auto sm:min-w-48">
            <label htmlFor="transfer-branch-filter" className="mb-1 block text-[13px] font-semibold">Filtrar por sucursal</label>
            <select id="transfer-branch-filter" className={controlClass} value={filter} onChange={(event) => {
              setFilter(event.target.value);
              setPage(1);
              setSelection(undefined);
              setConfirmation('');
            }}>
              <option value="">Todas las sucursales</option>
              {RECORDS_BRANCHES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
        )}
      </div>
      {confirmation && <p role="status" className="px-4 py-3 text-sm font-semibold text-[var(--brand-navy)] sm:px-5">{confirmation}</p>}
      {!result && <div className="px-4 py-5 sm:px-5"><TransferLoading>Cargando traspasos…</TransferLoading></div>}
      {result?.kind === 'error' && <div className="px-4 py-4 sm:px-5"><TransferLoadError message={result.message} reload={reload} /></div>}
      {result?.kind === 'ready' && (
        <>
          {result.rows.length > 0 ? (
            <ul className="divide-y divide-[var(--border-2)]">
              {result.rows.map((transfer) => {
                const open = selected?.id === transfer.id;
                const route = `${branchLabel(transfer.origen)} a ${branchLabel(transfer.destino)}`;
                return (
                  <li key={transfer.id} className="px-4 py-4 sm:px-5">
                    <div className="grid items-center gap-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,2fr)_auto]">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm font-semibold">
                          {branchLabel(transfer.origen)}
                          <ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-[var(--brand-navy)]" />
                          <span className="sr-only">a</span>
                          {branchLabel(transfer.destino)}
                        </p>
                        <p className="mt-0.5 text-[13px] text-[var(--text-2)]">{typeLabel[transfer.tipo]}</p>
                      </div>
                      <dl className="grid min-w-0 grid-cols-2 gap-2 text-[13px] sm:grid-cols-3">
                        <div>
                          <dt className="text-[var(--text-2)]">Imputación</dt>
                          <dd><time dateTime={transfer.fechaImputacion} className="whitespace-nowrap tabular-nums">{calendarDate(transfer.fechaImputacion)}</time></dd>
                        </div>
                        <div>
                          <dt className="text-[var(--text-2)]">Monto (CLP)</dt>
                          <dd className="font-semibold tabular-nums wrap-anywhere">{currency.format(transfer.monto)}</dd>
                        </div>
                        <div>
                          <dt className="sr-only">Estado</dt>
                          <dd><TransferStatus estado={transfer.estado} /></dd>
                        </div>
                      </dl>
                      <button type="button" aria-expanded={open} aria-label={`Ver detalle del traspaso de ${route}, ${currency.format(transfer.monto)} el ${calendarDate(transfer.fechaImputacion)}`}
                        className={`inline-flex justify-self-start items-center gap-1.5 ${secondaryButton}`}
                        onClick={(event) => {
                          setConfirmation('');
                          if (open) closeDetail();
                          else setSelection({ id: transfer.id, trigger: event.currentTarget, revision });
                        }}
                      >
                        Ver detalle <ChevronDown aria-hidden="true" className={`size-4 shrink-0 ${open ? 'rotate-180' : ''}`} />
                      </button>
                    </div>
                    {open && <TransferDetail transfer={transfer} scope={scope} close={closeDetail}
                      reload={() => {
                        closeAndFocusHistory();
                        reload();
                      }}
                      onSaved={(message) => {
                        setConfirmation(message);
                        closeAndFocusHistory();
                        if (pendingOnly) setPage(1);
                        onChanged();
                      }}
                    />}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p role="status" className="px-4 py-6 text-sm text-[var(--text-2)] sm:px-5">
              {page > 1 ? 'Esta página no tiene traspasos.'
                : pendingOnly ? 'No tienes solicitudes por aceptar.' : 'No hay traspasos para mostrar.'}
            </p>
          )}
          <InvoicePagination label="Páginas de traspasos" page={page} more={result.more} change={(next) => {
            setPage(next);
            setSelection(undefined);
            setConfirmation('');
            titleRef.current?.focus();
          }} />
        </>
      )}
    </section>
  );
}
