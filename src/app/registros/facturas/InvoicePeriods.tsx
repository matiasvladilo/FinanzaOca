import React, { useEffect, useId, useState, type FormEvent } from 'react';
import { INVOICE_API_PATH, MAX_INVOICE_REASON, type InvoicePeriod } from '@/lib/gestion-locales/invoice-contract';
import { controlClass, errorClass, panelClass, primaryButton, secondaryButton } from './invoice-ui';

const periodFormat = new Intl.DateTimeFormat('es-CL', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const currentMonth = new Intl.DateTimeFormat('sv-SE', { month: '2-digit', year: 'numeric', timeZone: 'America/Santiago' });

function PeriodManager() {
  const id = useId();
  const [month, setMonth] = useState(() => currentMonth.format(new Date()));
  const [reason, setReason] = useState('');
  const [periods, setPeriods] = useState<InvoicePeriod[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const period = month + '-01';
  const current = periods?.find((entry) => entry.periodo === period);
  const isClosed = current?.cerrado === true;

  useEffect(() => {
    const controller = new AbortController();
    const fallback = 'No se pudieron cargar los períodos.';
    async function load() {
      try {
        const response = await fetch(INVOICE_API_PATH + '?periodos=1', { signal: controller.signal, cache: 'no-store' });
        const body: { periodos?: InvoicePeriod[]; message?: string } | null = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!response.ok || !Array.isArray(body?.periodos)) { setLoadError(body?.message || fallback); return; }
        setPeriods(body.periodos);
      } catch {
        if (!controller.signal.aborted) setLoadError(fallback);
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);

  async function changePeriod(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!periods || busy || !month || !reason.trim()) return;
    setBusy(true);
    setMessage(null);
    const fallback = 'No se pudo confirmar el cambio de período.';
    try {
      const response = await fetch(INVOICE_API_PATH, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ periodo: period, cerrado: !isClosed, motivo: reason.trim() }),
      });
      const body: { ok?: boolean; message?: string } | null = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) {
        setMessage({ kind: 'error', text: body?.message || fallback });
        return;
      }
      setReason('');
      setMessage({ kind: 'success', text: isClosed ? 'Período reabierto.' : 'Período cerrado.' });
      setPeriods(null);
      setLoadError('');
      setAttempt((previous) => previous + 1);
    } catch {
      setMessage({ kind: 'error', text: fallback });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Períodos de Facturas" className="space-y-3 border-t border-[var(--border-2)] p-4 sm:p-5">
      {loadError && (
        <div className="flex flex-wrap gap-2">
          <p role="alert" className={errorClass}>{loadError}</p>
          <button type="button" className={secondaryButton} onClick={() => { setLoadError(''); setAttempt((previous) => previous + 1); }}>Reintentar carga</button>
        </div>
      )}
      {message && <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind === 'error' ? errorClass : 'text-sm font-semibold text-[var(--brand-navy)]'}>{message.text}</p>}
      <form onSubmit={changePeriod}>
        <fieldset disabled={!periods || busy} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-[minmax(10rem,14rem)_minmax(0,1fr)]">
            <div className="min-w-0">
              <label htmlFor={id + '-month'} className="mb-1.5 block text-[13px] font-semibold">Mes de emisión</label>
              <input id={id + '-month'} type="month" required value={month} className={controlClass}
                onChange={(event) => { setMonth(event.target.value); setMessage(null); }} />
              {periods && month && (
                <p className="mt-1 text-[13px] text-[var(--text-2)]">
                  {isClosed ? 'Cerrado' : 'Abierto'}{current && ` · Último cambio por ${current.actualizadoPor}`}
                </p>
              )}
            </div>
            <div>
              <label htmlFor={id + '-reason'} className="mb-1.5 block text-[13px] font-semibold">Motivo</label>
              <textarea id={id + '-reason'} value={reason} required rows={2} maxLength={MAX_INVOICE_REASON} className={controlClass}
                onChange={(event) => setReason(event.target.value)} />
            </div>
          </div>
          <button type="submit" className={primaryButton}>{busy ? 'Guardando…' : isClosed ? 'Reabrir período' : 'Cerrar período'}</button>
        </fieldset>
      </form>
      {!periods && !loadError && <p role="status" className="text-sm text-[var(--text-2)]">Cargando períodos…</p>}
      {!!periods?.some((entry) => entry.cerrado) && (
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">Meses cerrados</h3>
          <ul className="flex flex-wrap gap-1.5">
            {periods.filter((entry) => entry.cerrado).map((entry) => (
              <li key={entry.periodo}>
                <button type="button" className={secondaryButton}
                  onClick={() => { setMonth(entry.periodo.slice(0, 7)); setMessage(null); }}>
                  {periodFormat.format(new Date(entry.periodo + 'T00:00:00Z'))}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export default function InvoicePeriods() {
  const [expanded, setExpanded] = useState(false);
  return (
    <section className={panelClass}>
      <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <h2 className="text-[15px] font-bold">Períodos</h2>
        <button type="button" aria-expanded={expanded} className={secondaryButton} onClick={() => setExpanded((previous) => !previous)}>
          {expanded ? 'Cerrar panel' : 'Gestionar períodos'}
        </button>
      </div>
      {expanded && <PeriodManager />}
    </section>
  );
}
