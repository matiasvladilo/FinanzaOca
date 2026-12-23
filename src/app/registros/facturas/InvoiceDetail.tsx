import { ArrowLeft, History } from 'lucide-react';
import React, { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  INVOICE_API_PATH, MAX_INVOICE_REASON,
  type InvoiceAction, type InvoiceEvent, type InvoiceRecord, type InvoiceSnapshot,
} from '@/lib/gestion-locales/invoice-contract';
import { validateInvoiceInput, type InvoiceDraft } from '@/lib/gestion-locales/invoice-input';
import { InvoiceFields, type FieldErrors } from './InvoiceFields';
import InvoicePagination from './InvoicePagination';
import { branchLabel, controlClass, errorClass, focusClass, panelClass, primaryButton, secondaryButton, type InvoiceScope } from './invoice-ui';

const actionLabels: Record<InvoiceAction, [name: string, submit: string, success: string]> = {
  solicitar_correccion: ['Solicitar corrección', 'Enviar solicitud', 'Solicitud enviada.'],
  solicitar_anulacion: ['Solicitar anulación', 'Enviar solicitud', 'Solicitud enviada.'],
  corregir: ['Corregir factura', 'Guardar corrección', 'Corrección guardada.'],
  anular: ['Anular factura', 'Confirmar anulación', 'Factura anulada.'],
  restaurar: ['Restaurar factura', 'Confirmar restauración', 'Factura restaurada.'],
  rechazar: ['Rechazar solicitud', 'Confirmar rechazo', 'Solicitud rechazada.'],
};
const eventLabels: Record<InvoiceEvent['tipo'], string> = {
  created: 'Factura registrada',
  solicitar_correccion: 'Corrección solicitada',
  solicitar_anulacion: 'Anulación solicitada',
  corregir: 'Factura corregida',
  anular: 'Factura anulada',
  restaurar: 'Factura restaurada',
  rechazar: 'Solicitud rechazada',
};
const snapshotLabels = {
  fecha: 'Fecha de ingreso', fechaEmision: 'Fecha de vencimiento', tipo: 'Tipo', proveedor: 'Proveedor o emisor',
  totalFactura: 'Total factura (CLP)', numeroFactura: 'Número de factura', medioPago: 'Medio de pago',
  numeroCheque: 'Número de cheque', informacionPago: 'Información de pago', estado: 'Estado', solicitud: 'Solicitud',
} as const satisfies Partial<Record<keyof InvoiceSnapshot, string>>;
type SnapshotField = keyof typeof snapshotLabels;
const snapshotFields = Object.keys(snapshotLabels) as SnapshotField[];
const statusLabels = { registrada: 'Registrada', anulada: 'Anulada', correccion: 'Corrección', anulacion: 'Anulación' };
const dateTime = new Intl.DateTimeFormat('es-CL', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago' });
const money = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' });

function displayValue(key: SnapshotField, value: InvoiceSnapshot[SnapshotField]) {
  if (value === null) return 'Sin definir';
  if (key === 'totalFactura') return money.format(Number(value));
  if (key === 'tipo') return value === 'GASTO' ? 'Gasto' : 'Ingreso';
  if (key === 'estado' || key === 'solicitud') return statusLabels[value as keyof typeof statusLabels];
  if (key === 'fecha' || key === 'fechaEmision') return String(value).split('-').reverse().join('-');
  return String(value);
}

function availableActions(invoice: InvoiceRecord, scope: InvoiceScope): InvoiceAction[] {
  if (scope.role === 'local') {
    return invoice.estado === 'registrada' && !invoice.solicitud
      ? ['solicitar_correccion', 'solicitar_anulacion'] : [];
  }
  if (invoice.estado === 'anulada') return ['restaurar'];
  if (invoice.solicitud === 'correccion') return ['corregir', 'rechazar'];
  if (invoice.solicitud === 'anulacion') return ['anular', 'rechazar'];
  return ['corregir', 'anular'];
}

function EventTimeline({ events }: { events: InvoiceEvent[] }) {
  return (
    <ol className="divide-y divide-[var(--border)]">
      {events.map((event) => {
        const previous = event.anterior;
        const changed = previous ? snapshotFields.filter((field) => previous[field] !== event.actual[field]) : [];
        return (
          <li key={event.id} className="space-y-2 px-4 py-4 text-[13px] [overflow-wrap:anywhere] sm:px-5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="text-sm font-semibold">{eventLabels[event.tipo]}</p>
              <p className="text-[var(--text-2)]">{event.actor} · <time dateTime={event.creadoEn}>{dateTime.format(new Date(event.creadoEn))}</time></p>
            </div>
            {event.motivo && <p>{event.motivo}</p>}
            {event.autorizacionPeriodo && <p className="font-semibold text-[var(--brand-navy)]">Ajuste autorizado en período cerrado</p>}
            {previous && changed.length > 0 && (
              <dl className="grid gap-2 pt-1 lg:grid-cols-2">
                {changed.map((field) => (
                  <div key={field} className="min-w-0 rounded-lg bg-[var(--bg)] p-3">
                    <dt className="font-semibold">{snapshotLabels[field]}</dt>
                    <dd className="mt-2 grid grid-cols-2 gap-2">
                      <div className="min-w-0">
                        <span className="block text-xs text-[var(--text-2)]">Valor anterior</span>
                        {displayValue(field, previous[field])}
                      </div>
                      <div className="min-w-0">
                        <span className="block text-xs text-[var(--text-2)]">Valor nuevo</span>
                        <span className="font-semibold text-[var(--brand-navy)]">{displayValue(field, event.actual[field])}</span>
                      </div>
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </li>
        );
      })}
    </ol>
  );
}

type ActionFailure = { message: string; code?: string; errors?: FieldErrors };

function ActionForm({ action, invoice, busy, checking, setBusy, cancel, refresh, onSuccess }: {
  action: InvoiceAction;
  invoice: InvoiceRecord;
  busy: boolean;
  checking: boolean;
  setBusy: (busy: boolean) => void;
  cancel: () => void;
  refresh: () => void;
  onSuccess: (message: string) => void;
}) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [paymentMethod, setPaymentMethod] = useState(invoice.medioPago ?? '');
  const [failure, setFailure] = useState<ActionFailure | null>(null);
  const [periodClosed, setPeriodClosed] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const correcting = action === 'corregir';
  const stale = failure?.code === 'stale' || failure?.code === 'invalid_state';

  useEffect(() => {
    const field = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    const details = field?.closest('details');
    if (details) details.open = true;
    field?.focus();
  }, [failure]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || checking || stale || (periodClosed && !authorized)) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const motivo = String(values.motivo ?? '').trim();
    if (!motivo) {
      setFailure({ message: 'Ingresa el motivo de la acción.', errors: { motivo: 'Ingresa un motivo.' } });
      return;
    }
    let cambios: InvoiceDraft | undefined;
    if (correcting) {
      const validated = validateInvoiceInput({ ...values, totalFactura: Number(values.totalFactura) });
      if (!validated.ok) {
        setFailure({ message: 'Revisa los campos indicados.', errors: validated.errors });
        return;
      }
      cambios = validated.invoice;
    }
    setBusy(true);
    setFailure(null);
    const fallback = 'No se pudo confirmar el cambio. Revisa el historial antes de reintentar.';
    try {
      const response = await fetch(INVOICE_API_PATH, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          facturaId: invoice.id, sucursal: invoice.sucursal, revision: invoice.revision,
          accion: action, motivo, autorizarPeriodo: authorized, cambios,
        }),
      });
      const body: (ActionFailure & { ok?: boolean }) | null = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) {
        if (body?.code === 'period_closed') setPeriodClosed(true);
        setFailure({ ...body, message: body?.message || fallback });
        return;
      }
      onSuccess(actionLabels[action][2]);
    } catch {
      setFailure({ message: fallback });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={form} onSubmit={submit} noValidate onChange={(event) => {
      if (event.target instanceof HTMLInputElement && event.target.name === 'fechaEmision') {
        setPeriodClosed(false);
        setAuthorized(false);
        if (failure?.code === 'period_closed') setFailure(null);
      }
    }} className="rounded-xl border border-[var(--border-2)] bg-[var(--card)] p-3 sm:p-4">
      <h4 className="mb-3 text-sm font-bold">{actionLabels[action][0]}</h4>
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        {correcting && <InvoiceFields invoice={invoice} errors={failure?.errors} paymentMethod={paymentMethod} setPaymentMethod={setPaymentMethod} />}
        <div>
          <label htmlFor={id} className="mb-1.5 block text-[13px] font-semibold">Motivo</label>
          <textarea id={id} name="motivo" rows={2} required maxLength={MAX_INVOICE_REASON} className={controlClass}
            aria-invalid={failure?.errors?.motivo ? true : undefined} />
        </div>
        {failure && <p role="alert" className={errorClass}>{failure.message}</p>}
        {periodClosed && (
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
            <input type="checkbox" checked={authorized} onChange={(event) => setAuthorized(event.target.checked)} className="size-4 shrink-0 accent-[var(--brand-navy)]" />
            Autorizar ajuste en período cerrado
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          {stale ? <button type="button" onClick={refresh} className={primaryButton}>Actualizar listado</button>
            : <button type="submit" disabled={checking || (periodClosed && !authorized)} className={primaryButton}>{busy ? 'Guardando…' : actionLabels[action][1]}</button>}
          <button type="button" className={secondaryButton} onClick={cancel}>Volver</button>
        </div>
      </fieldset>
    </form>
  );
}

export default function InvoiceDetail({ scope, invoice, close, checking, refresh, onSuccess }: {
  scope: InvoiceScope;
  invoice: InvoiceRecord;
  close: () => void;
  checking: boolean;
  refresh: () => void;
  onSuccess: (message: string) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [action, setAction] = useState<InvoiceAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<{ events: InvoiceEvent[]; more: boolean } | { error: string } | null>(null);
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { heading.current?.focus(); }, []);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ factura: invoice.id, sucursal: invoice.sucursal });
    if (page > 1) query.set('pagina', String(page));
    const fallback = 'No se pudo cargar el historial de esta factura.';
    async function load() {
      try {
        const response = await fetch(INVOICE_API_PATH + '?' + query, { signal: controller.signal, cache: 'no-store' });
        const body: { eventos?: InvoiceEvent[]; hayMas?: boolean; message?: string } | null = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        setHistory(response.ok && Array.isArray(body?.eventos)
          ? { events: body.eventos, more: body.hayMas === true } : { error: body?.message || fallback });
      } catch {
        if (!controller.signal.aborted) setHistory({ error: fallback });
      }
    }
    void load();
    return () => controller.abort();
  }, [invoice.id, invoice.sucursal, page, attempt]);

  const actions = availableActions(invoice, scope);
  const currentFields = ['fechaEmision', 'totalFactura', 'medioPago', 'numeroCheque', 'informacionPago'] as const;
  return (
    <section aria-label="Detalle de factura" className="mx-auto max-w-4xl space-y-4 px-3 pb-5 pt-2 sm:px-6">
      <button type="button" onClick={close} disabled={busy}
        className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm font-semibold text-[var(--brand-navy)] hover:bg-[var(--active-bg)] disabled:cursor-not-allowed disabled:opacity-60 ${focusClass}`}>
        <ArrowLeft aria-hidden="true" className="size-4" /> Volver al listado
      </button>
      <div className={`${panelClass} space-y-4 p-4 sm:p-5`}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <h3 tabIndex={-1} ref={heading} className="text-lg font-bold">{invoice.proveedor}</h3>
            <p className="mt-0.5 text-sm text-[var(--text-2)]">{branchLabel(invoice.sucursal)} · {invoice.numeroFactura ? `N.º ${invoice.numeroFactura}` : 'Sin número'} · {statusLabels[invoice.estado]}</p>
          </div>
          {invoice.solicitud && <p className="rounded-full bg-[var(--active-bg)] px-3 py-1 text-xs font-semibold text-[var(--brand-navy)]">
            Solicitud pendiente de {statusLabels[invoice.solicitud].toLowerCase()}
          </p>}
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-[var(--border)] pt-3 text-[13px] [overflow-wrap:anywhere] sm:grid-cols-3">
          {currentFields.map((field) => invoice[field] !== null && (
            <div key={field}><dt className="text-[var(--text-2)]">{snapshotLabels[field]}</dt><dd className="font-semibold">{displayValue(field, invoice[field])}</dd></div>
          ))}
        </dl>
        {action ? <ActionForm key={action} action={action} invoice={invoice} busy={busy} checking={checking} setBusy={setBusy}
          cancel={() => setAction(null)} refresh={refresh} onSuccess={onSuccess} />
          : actions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {actions.map((option) => (
                <button key={option} type="button" className={secondaryButton}
                  disabled={checking} onClick={() => setAction(option)}>{actionLabels[option][0]}</button>
              ))}
            </div>
          )}
      </div>
      <div className={panelClass}>
        <h4 className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-3 text-sm font-bold sm:px-5">
          <History aria-hidden="true" className="size-4 text-[var(--brand-navy)]" /> Historial de cambios
        </h4>
        {!history ? <p role="status" className="p-4 text-sm text-[var(--text-2)] sm:px-5">Cargando historial…</p>
          : 'error' in history ? (
            <div className="space-y-2 p-4 sm:px-5">
              <p role="alert" className={errorClass}>{history.error}</p>
              <button type="button" className={secondaryButton} onClick={() => { setHistory(null); setAttempt((current) => current + 1); }}>Reintentar historial</button>
            </div>
          ) : (
            <>
              {history.events.length ? <EventTimeline events={history.events} /> : <p className="p-4 text-sm text-[var(--text-2)] sm:px-5">Esta página no tiene movimientos.</p>}
              <InvoicePagination label="Páginas del historial de factura" page={page} more={history.more} change={(next) => {
                setHistory(null);
                setPage(next);
              }} />
            </>
          )}
      </div>
    </section>
  );
}
