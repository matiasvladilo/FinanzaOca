import { AlertCircle, LoaderCircle } from 'lucide-react';
import React, { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { MERMA_API_PATH, MERMA_REASON_MAX, type MermaAction, type MermaRecord } from '@/lib/gestion-locales/merma-contract';
import { branchLabel, controlClass, errorClass, primaryButton, secondaryButton, type InvoiceScope } from '../facturas/invoice-ui';
import MermaInputs from './MermaInputs';
import {
  actions, availableActions, mermaCurrency, mermaTimestamp, readMermaFields, requestLabel, statusLabel, type MermaFailure,
} from './merma-ui';

function ActionForm({ action, merma, scope, today, cancel, reload, onChanged }: {
  action: MermaAction;
  merma: MermaRecord;
  scope: InvoiceScope;
  today: string;
  cancel: () => void;
  reload: () => void;
  onChanged: (message: string, date: string) => void;
}) {
  const reasonId = useId();
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const submitting = useRef(false);
  const [failure, setFailure] = useState<MermaFailure>();
  const [busy, setBusy] = useState(false);
  const correcting = action === 'corregir';
  const stale = failure?.code === 'stale' || failure?.code === 'invalid_state';

  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    if (failure?.errors) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [failure]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || stale) return;
    const data = new FormData(event.currentTarget);
    const motivo = String(data.get('motivo') ?? '').trim();
    const correction = correcting ? readMermaFields(data, today) : undefined;
    const errors = correction?.errors ?? {};
    if (!motivo || [...motivo].length > MERMA_REASON_MAX) {
      errors.motivo = `Ingresa un motivo de hasta ${MERMA_REASON_MAX} caracteres.`;
    }
    if (Object.keys(errors).length) {
      setFailure({ message: 'Revisa los campos indicados.', errors });
      return;
    }

    submitting.current = true;
    setBusy(true);
    setFailure(undefined);
    const fallback = 'No se pudo confirmar el cambio de merma. Revisa el listado antes de reintentar.';
    try {
      const response = await fetch(MERMA_API_PATH, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: merma.id, revision: merma.revision, accion: action, motivo,
          ...(scope.role === 'admin' ? { sucursal: merma.sucursal } : {}),
          ...correction?.fields,
        }),
      });
      const result: (MermaFailure & { ok?: boolean }) | null = await response.json().catch(() => null);
      if (!response.ok || !result?.ok) {
        setFailure({ ...result, message: result?.message || fallback });
        return;
      }
      onChanged(actions[action].success, correction?.fields.fecha ?? merma.fecha);
    } catch {
      setFailure({ message: fallback });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <form ref={form} onSubmit={submit} noValidate className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card)] p-3 sm:p-4">
      <h4 ref={heading} tabIndex={-1} className="text-[13px] font-bold">{actions[action].label}</h4>
      <fieldset disabled={busy || stale} className="min-w-0 space-y-3">
        {correcting && <MermaInputs errors={failure?.errors} today={today} initial={merma} />}
        <div>
          <label htmlFor={reasonId} className="mb-1.5 block text-[13px] font-semibold">Motivo</label>
          <textarea id={reasonId} name="motivo" rows={3} className={controlClass} required
            aria-invalid={failure?.errors?.motivo ? true : undefined}
            aria-describedby={failure?.errors?.motivo ? reasonId + '-error' : undefined} />
          {failure?.errors?.motivo && <p id={reasonId + '-error'} className="mt-1 text-[13px] text-[var(--risk-text)]">{failure.errors.motivo}</p>}
        </div>
      </fieldset>
      {failure && <p role="alert" className={errorClass}><AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{failure.message}</p>}
      <div className="flex flex-wrap gap-2">
        {stale ? <button type="button" className={primaryButton} onClick={reload}>Actualizar listado</button> : (
          <button type="submit" className={`${primaryButton} inline-flex items-center gap-2`} disabled={busy}>
            {busy && <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />}
            {busy ? 'Guardando…' : actions[action].submit}
          </button>
        )}
        <button type="button" className={secondaryButton} onClick={cancel} disabled={busy}>Volver</button>
      </div>
    </form>
  );
}

export default function MermaDetail({ scope, merma, today, close, reload, onChanged }: {
  scope: InvoiceScope;
  merma: MermaRecord;
  today: string;
  close: () => void;
  reload: () => void;
  onChanged: (message: string, date: string) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [action, setAction] = useState<MermaAction | null>(null);
  const options = availableActions(merma, scope);
  useEffect(() => { heading.current?.focus(); }, []);

  function cancelAction() {
    setAction(null);
    heading.current?.focus();
  }

  return (
    <section aria-label="Detalle de merma" className="space-y-3 border-b border-[var(--border)] bg-[var(--bg)] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <h3 ref={heading} tabIndex={-1} className="text-[15px] font-bold">{merma.producto}</h3>
          <p className="text-[13px] text-[var(--text-2)]">{branchLabel(merma.sucursal)} · {statusLabel[merma.estado]}</p>
          {merma.solicitud && (
            <p className="text-[13px] font-semibold text-[var(--brand-navy)]">Solicitud pendiente de {requestLabel[merma.solicitud]}</p>
          )}
        </div>
        <button type="button" className={secondaryButton} onClick={close}>Cerrar detalle</button>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-[13px] [overflow-wrap:anywhere] sm:grid-cols-3 lg:grid-cols-6">
        <div><dt className="text-[var(--text-2)]">Tipo</dt><dd className="font-semibold">{merma.tipo}</dd></div>
        <div><dt className="text-[var(--text-2)]">Fecha de merma</dt><dd className="font-semibold"><MermaDate date={merma.fecha} /></dd></div>
        <div><dt className="text-[var(--text-2)]">Monto</dt><dd className="font-semibold">{mermaCurrency.format(merma.monto)}</dd></div>
        <div><dt className="text-[var(--text-2)]">Registrada por</dt><dd>{merma.creadoPor}</dd></div>
        <div>
          <dt className="text-[var(--text-2)]">Registro</dt>
          <dd><time dateTime={merma.creadoEn}>{mermaTimestamp.format(new Date(merma.creadoEn))}</time></dd>
        </div>
        {merma.actualizadoEn !== merma.creadoEn && (
          <div>
            <dt className="text-[var(--text-2)]">Última actualización</dt>
            <dd><time dateTime={merma.actualizadoEn}>{mermaTimestamp.format(new Date(merma.actualizadoEn))}</time></dd>
          </div>
        )}
      </dl>
      {action ? (
        <ActionForm key={action} action={action} merma={merma} scope={scope} today={today}
          cancel={cancelAction} reload={reload} onChanged={onChanged} />
      ) : options.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {options.map((option) => (
            <button key={option} type="button" className={secondaryButton} onClick={() => setAction(option)}>{actions[option].label}</button>
          ))}
        </div>
      )}
    </section>
  );
}

export function MermaDate({ date }: { date: string }) {
  const [year, month, day] = date.split('-');
  return <time dateTime={date} className="whitespace-nowrap tabular-nums">{day}/{month}/{year}</time>;
}
