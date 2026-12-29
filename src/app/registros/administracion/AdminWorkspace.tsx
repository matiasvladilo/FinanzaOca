'use client';

import { AlertCircle, CheckCircle2, ClipboardList, LoaderCircle } from 'lucide-react';
import React, { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { hoyISOChile } from '@/lib/date-utils';
import { ADMIN_API_PATH, ADMIN_CONSOLIDATE_PATH, ADMIN_MODULES, type AdminResult, type AdminRow, type AdminView } from '@/lib/gestion-locales/admin-contract';
import CierreCajaDetail from '../cierre-caja/CierreCajaDetail';
import InvoiceDetail from '../facturas/InvoiceDetail';
import InvoicePagination from '../facturas/InvoicePagination';
import { errorClass, focusClass, panelClass, secondaryButton, type InvoiceScope } from '../facturas/invoice-ui';
import MermaDetail from '../merma/MermaDetail';
import TransferDetail from '../traspasos/TransferDetail';
import { calendarDate, currency, timestamp, TransferStatus } from '../traspasos/transfer-ui';
import AdminFilters, { type AdminFilterValues } from './AdminFilters';
import RecordRows, { adminViewLabel, isConsolidated, RecordHistory, recordSummary } from './AdminRecords';

const views = ['por-revisar', ...ADMIN_MODULES] as const;
const adminScope: InvoiceScope = { role: 'admin' };

type ViewState = { draft: AdminFilterValues; applied: AdminFilterValues; page: number; cursors: (string | undefined)[] };
const initialState: ViewState = { draft: {}, applied: {}, page: 1, cursors: [undefined] };
type Selection = { row: AdminRow; trigger: HTMLButtonElement };

function listUrl(view: AdminView, { page, cursors, applied }: ViewState) {
  const params = new URLSearchParams({ vista: view });
  for (const [name, value] of Object.entries(applied)) {
    if (value && (name !== 'campoFecha' || applied.desde || applied.hasta)) params.set(name, value);
  }
  if (view === 'facturas' && (applied.desde || applied.hasta) && !params.has('campoFecha')) params.set('campoFecha', 'vencimiento');
  if (view === 'por-revisar') {
    const cursor = cursors[page - 1];
    if (cursor) params.set('cursor', cursor);
  } else if (page > 1) {
    params.set('pagina', String(page));
  }
  return `${ADMIN_API_PATH}?${params}`;
}

function OpenRecord({ row, close, reload, onChanged }: {
  row: AdminRow;
  close: () => void;
  reload: () => void;
  onChanged: (message: string) => void;
}) {
  const today = hoyISOChile();
  const transfer = row.modulo === 'traspasos' ? row.registro : undefined;
  const summary = transfer ? recordSummary(row) : null;
  return (
    <div className="space-y-3">
      <div className={`${panelClass} flex flex-wrap items-center justify-between gap-x-4 px-3 py-2 sm:px-4`}>
        {row.solicitadoEn && (
          <div className="min-w-0 py-1 text-sm wrap-anywhere">
            <p className="font-semibold">Solicitud <time dateTime={row.solicitadoEn}>{timestamp.format(new Date(row.solicitadoEn))}</time></p>
            {row.solicitadoPor && <p className="text-xs text-[var(--text-2)]">{row.solicitadoPor}</p>}
            {row.motivo && <p className="mt-1 whitespace-pre-wrap">{row.motivo}</p>}
          </div>
        )}
        {transfer && summary && (
          <div className="min-w-0 py-1 text-sm wrap-anywhere">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-bold">{summary.title}</p>
              <TransferStatus estado={transfer.estado} />
            </div>
            <p className="mt-1 text-[var(--text-2)]">{summary.branch} · {currency.format(summary.amount)} · <time dateTime={summary.date}>{calendarDate(summary.date)}</time></p>
          </div>
        )}
        <div className="ml-auto"><RecordHistory row={row} /></div>
      </div>
      {row.modulo === 'facturas' && <InvoiceDetail scope={adminScope} invoice={row.registro} close={close} checking={false} refresh={reload} onSuccess={onChanged} />}
      {row.modulo === 'cierre-caja' && <CierreCajaDetail scope={adminScope} cash={row.registro} today={today} close={close} reload={reload} onChanged={onChanged} />}
      {row.modulo === 'merma' && <MermaDetail scope={adminScope} merma={row.registro} today={today} close={close} reload={reload} onChanged={onChanged} />}
      {transfer && <TransferDetail scope={adminScope} transfer={transfer} close={close} reload={reload} onSaved={onChanged} />}
    </div>
  );
}

export default function AdminWorkspace() {
  const id = useId();
  const [view, setView] = useState<AdminView>('por-revisar');
  const [viewStates, setViewStates] = useState<Partial<Record<AdminView, ViewState>>>({});
  const [result, setResult] = useState<{ key: string; data: AdminResult | { error: string } }>();
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [feedback, setFeedback] = useState('');
  const [consolidating, setConsolidating] = useState<string | null>(null);
  const [consolidateError, setConsolidateError] = useState('');
  const returnFocus = useRef<HTMLButtonElement | 'results' | null>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const viewState = viewStates[view] ?? initialState;
  const { page } = viewState;
  const endpoint = listUrl(view, viewState);
  const key = `${endpoint}:${attempt}`;
  const data = result?.key === key ? result.data : undefined;
  const records = data && !('error' in data) ? data : undefined;
  const more = records?.hayMas === true && (view !== 'por-revisar' || Boolean(records.siguiente));

  useEffect(() => {
    const controller = new AbortController();
    const fallback = 'No se pudieron cargar los registros.';
    async function load() {
      try {
        const response = await fetch(endpoint, { signal: controller.signal, cache: 'no-store' });
        const body: AdminResult & { message?: string } | null = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        setResult({ key, data: response.ok && Array.isArray(body?.registros) ? body : { error: body?.message || fallback } });
      } catch {
        if (!controller.signal.aborted) setResult({ key, data: { error: fallback } });
      }
    }
    void load();
    return () => controller.abort();
  }, [endpoint, key]);

  useEffect(() => {
    if (selected || !returnFocus.current) return;
    if (returnFocus.current === 'results') resultsHeading.current?.focus();
    else returnFocus.current.focus();
    returnFocus.current = null;
  }, [selected]);

  function updateView(update: Partial<ViewState>) {
    setViewStates((current) => ({ ...current, [view]: { ...(current[view] ?? initialState), ...update } }));
  }

  function switchView(next: AdminView) {
    if (view === next) return;
    setView(next);
    setSelected(null);
    setFeedback('');
  }

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = (index + views.length - 1) % views.length; break;
      case 'ArrowRight': next = (index + 1) % views.length; break;
      case 'Home': next = 0; break;
      case 'End': next = views.length - 1; break;
      default: return;
    }
    event.preventDefault();
    document.getElementById(`${id}-tab-${views[next]}`)?.focus();
  }

  function applyFilters(draft = viewState.draft) {
    const applied = Object.fromEntries(Object.entries(draft).map(([name, value]) => [name, value.trim()]));
    updateView({ applied, page: 1, cursors: initialState.cursors });
    setAttempt((value) => value + 1);
    resultsHeading.current?.focus();
  }

  function clearFilters() {
    updateView(initialState);
    setAttempt((value) => value + 1);
  }

  function changePage(next: number) {
    if (view === 'por-revisar' && next > page) {
      if (!records?.siguiente) return;
      updateView({ page: next, cursors: [...viewState.cursors.slice(0, page), records.siguiente] });
    } else {
      updateView({ page: next });
    }
    resultsHeading.current?.focus();
  }

  /** Alterna la marca y actualiza la fila en el lugar, sin recargar la página:
   *  así la factura queda en verde a la vista aunque un filtro de "Sin
   *  consolidar" la saque en la próxima carga. */
  async function toggleConsolidation(row: AdminRow) {
    if (row.modulo !== 'facturas' || consolidating) return;
    const consolidada = !isConsolidated(row);
    setConsolidating(row.registro.id);
    setConsolidateError('');
    try {
      const response = await fetch(ADMIN_CONSOLIDATE_PATH, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: row.registro.id, sucursal: row.registro.sucursal, consolidada }),
      });
      if (!response.ok) {
        const body: { message?: string } | null = await response.json().catch(() => null);
        throw new Error(body?.message || 'No se pudo guardar la consolidación.');
      }
      const consolidadaEn = consolidada ? new Date().toISOString() : null;
      // Con un filtro de consolidación aplicado, la factura que deja de
      // cumplirlo sale de la lista; sin filtro, queda en su lugar (en verde).
      const filtro = viewState.applied.consolidacion;
      const leavesList = Boolean(filtro) && (filtro === 'si') !== consolidada;
      setResult((current) => {
        if (!current || 'error' in current.data) return current;
        const registros = current.data.registros.flatMap((item) => {
          if (item.modulo !== 'facturas' || item.registro.id !== row.registro.id) return [item];
          if (leavesList) return [];
          return [{ ...item, registro: { ...item.registro, consolidadaEn, consolidadaPor: consolidada ? item.registro.consolidadaPor : null } }];
        });
        return { ...current, data: { ...current.data, registros } };
      });
      if (leavesList) {
        const { title } = recordSummary(row);
        setFeedback(consolidada ? `${title} quedó consolidada.` : `${title} quedó sin consolidar.`);
      }
    } catch (error) {
      setConsolidateError(error instanceof Error ? error.message : 'No se pudo guardar la consolidación.');
    } finally {
      setConsolidating(null);
    }
  }

  function reload(message = '') {
    if (selected?.trigger.isConnected) returnFocus.current = 'results';
    setSelected((current) => current === selected ? null : current);
    setFeedback(message);
    updateView({ page: 1, cursors: initialState.cursors });
    setAttempt((value) => value + 1);
  }

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Vistas de administración" className="flex flex-wrap gap-1.5 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-2">
        {views.map((option, index) => (
          <button key={option} id={`${id}-tab-${option}`} type="button" role="tab" aria-selected={view === option}
            aria-controls={`${id}-panel-${option}`} tabIndex={view === option ? 0 : -1} onKeyDown={(event) => onTabKey(event, index)}
            onClick={() => switchView(option)}
            className={`min-h-11 cursor-pointer rounded-xl px-3 text-[13px] font-semibold sm:px-4 sm:text-sm ${focusClass} ${view === option
              ? 'bg-[var(--brand-navy)] text-white' : 'text-[var(--brand-navy)] hover:bg-[var(--hover)]'}`}>
            {adminViewLabel[option]}
          </button>
        ))}
      </div>
      {views.map((option) => (
        <div key={option} id={`${id}-panel-${option}`} role="tabpanel" aria-labelledby={`${id}-tab-${option}`} hidden={view !== option}>
          {view === option && (
            <>
              <div role="status">
                {feedback && (
                  <p className="mb-3 rounded-xl border border-[var(--border)] bg-[var(--card)] p-3 text-sm font-semibold text-[var(--brand-navy)]">
                    <CheckCircle2 aria-hidden="true" className="mr-1.5 inline size-4" /> {feedback}
                  </p>
                )}
              </div>
              <div hidden={Boolean(selected)} className="space-y-4">
                <AdminFilters view={view} values={viewState.draft} onChange={(draft) => updateView({ draft })} onApply={applyFilters} onClear={clearFilters} />
                <section className={panelClass} aria-labelledby={`${id}-results`}>
                  <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-4 py-3 sm:px-5">
                    <ClipboardList aria-hidden="true" className="size-[18px] text-[var(--brand-navy)]" />
                    <h2 id={`${id}-results`} tabIndex={-1} ref={resultsHeading} className="text-[15px] font-bold">{view === 'por-revisar' ? 'Solicitudes pendientes' : adminViewLabel[view]}</h2>
                  </div>
                  {!data && <p role="status" className="flex items-center gap-2 px-4 py-5 text-sm text-[var(--text-2)] sm:px-5">
                    <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" /> Cargando registros…
                  </p>}
                  {data && 'error' in data && (
                    <div className="space-y-3 p-4 sm:p-5">
                      <p role="alert" className={errorClass}><AlertCircle aria-hidden="true" className="size-4 shrink-0" />{data.error}</p>
                      <button type="button" className={secondaryButton} onClick={() => setAttempt((value) => value + 1)}>Reintentar</button>
                    </div>
                  )}
                  {records && (
                    <>
                      {consolidateError && (
                        <p role="alert" className={`${errorClass} mx-4 mt-3 sm:mx-5`}><AlertCircle aria-hidden="true" className="size-4 shrink-0" />{consolidateError}</p>
                      )}
                      {records.registros.length > 0 ? <RecordRows rows={records.registros} view={view}
                        onConsolidate={view === 'facturas' ? toggleConsolidation : undefined} consolidating={consolidating} onOpen={(row, trigger) => {
                        setFeedback('');
                        setSelected({ row, trigger });
                      }} /> : (
                        <p className="px-4 py-5 text-sm text-[var(--text-2)] sm:px-5">
                          {page > 1 ? 'No hay registros en esta página.'
                            : Object.entries(viewState.applied).some(([name, value]) => name !== 'campoFecha' && value) ? 'No hay registros para los filtros aplicados.'
                              : view === 'por-revisar' ? 'No hay solicitudes pendientes.' : 'No hay registros en esta vista.'}
                        </p>
                      )}
                      <InvoicePagination label="Páginas de resultados" page={page} more={more} change={changePage} />
                    </>
                  )}
                </section>
              </div>
              {selected && <OpenRecord row={selected.row} close={() => { returnFocus.current = selected.trigger; setSelected(null); }} reload={reload} onChanged={reload} />}
            </>
          )}
        </div>
      ))}
    </div>
  );
}
