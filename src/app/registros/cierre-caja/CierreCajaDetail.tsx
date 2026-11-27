import { AlertCircle, LoaderCircle } from 'lucide-react';
import React, { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { CASH_API_PATH, CASH_REASON_MAX, type CashAction, type CashRecord } from '@/lib/gestion-locales/cash-contract';
import { branchLabel, controlClass, errorClass, primaryButton, secondaryButton, type InvoiceScope } from '../facturas/invoice-ui';
import CierreCajaInputs, { CashTotal } from './CierreCajaInputs';
import {
  availableCashActions, cashActions, cashCurrency, cashPayments, cashRequestLabel, cashStateLabel, cashTimestamp,
  formatCashDate, readCashFields, type CashFailure,
} from './cash-ui';

function ActionForm({ action, cash, scope, today, cancel, reload, onChanged }: {
  action: CashAction;
  cash: CashRecord;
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
  const [failure, setFailure] = useState<CashFailure>();
  const [busy, setBusy] = useState(false);
  const [payments, setPayments] = useState(() => ({
    efectivo: String(cash.efectivo), tarjetas: String(cash.tarjetas), transferencias: String(cash.transferencias),
  }));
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
    const correction = correcting ? readCashFields(data, today) : undefined;
    const errors = correction?.errors ?? {};
    if (!motivo || [...motivo].length > CASH_REASON_MAX) {
      errors.motivo = `Ingresa un motivo de hasta ${CASH_REASON_MAX} caracteres.`;
    }
    if (Object.keys(errors).length) {
      setFailure({ message: 'Revisa los campos indicados.', errors });
      return;
    }

    submitting.current = true;
    setBusy(true);
    setFailure(undefined);
    const fallback = 'No se pudo confirmar el cambio. Revisa el listado antes de reintentar.';
    try {
      const response = await fetch(CASH_API_PATH, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: cash.id, revision: cash.revision, accion: action, motivo,
          ...(scope.role === 'admin' ? { sucursal: cash.sucursal } : {}),
          ...correction?.fields,
        }),
      });
      const result: (CashFailure & { ok?: boolean }) | null = await response.json().catch(() => null);
      if (!response.ok || !result?.ok) {
        setFailure({ ...result, message: result?.message || fallback });
        return;
      }
      onChanged(cashActions[action].success, correction?.fields.fecha ?? cash.fecha);
    } catch {
      setFailure({ message: fallback });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <form ref={form} onSubmit={submit} noValidate className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card)] p-3 sm:p-4">
      <h4 ref={heading} tabIndex={-1} className="text-[13px] font-bold">{cashActions[action].label}</h4>
      <fieldset disabled={busy || stale} className="min-w-0 space-y-3">
        {correcting && (
          <CierreCajaInputs today={today} date={cash.fecha} responsible={cash.responsable}
            values={payments} onChange={setPayments} errors={failure?.errors} />
        )}
        <div>
          <label htmlFor={reasonId} className="mb-1.5 block text-[13px] font-semibold">Motivo</label>
          <textarea id={reasonId} name="motivo" rows={3} className={controlClass} required
            aria-invalid={failure?.errors?.motivo ? true : undefined}
            aria-describedby={failure?.errors?.motivo ? reasonId + '-error' : undefined} />
          {failure?.errors?.motivo && <p id={reasonId + '-error'} className="mt-1 text-[13px] text-[var(--risk-text)]">{failure.errors.motivo}</p>}
        </div>
      </fieldset>
      {failure && (
        <p role="alert" className={errorClass}>
          <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{failure.message}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {correcting && <CashTotal values={payments} />}
        <div className="flex flex-wrap gap-2">
          {stale ? <button type="button" className={primaryButton} onClick={reload}>Actualizar listado</button> : (
            <button type="submit" className={`${primaryButton} inline-flex items-center gap-2`} disabled={busy}>
              {busy && <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />}
              {busy ? 'Guardando…' : cashActions[action].submit}
            </button>
          )}
          <button type="button" className={secondaryButton} onClick={cancel} disabled={busy}>Volver</button>
        </div>
      </div>
    </form>
  );
}

export default function CierreCajaDetail({ scope, cash, today, close, reload, onChanged }: {
  scope: InvoiceScope;
  cash: CashRecord;
  today: string;
  close: () => void;
  reload: () => void;
  onChanged: (message: string, date: string) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [action, setAction] = useState<CashAction | null>(null);
  const options = availableCashActions(cash, scope);
  useEffect(() => { heading.current?.focus(); }, []);

  function cancelAction() {
    setAction(null);
    heading.current?.focus();
  }

  return (
    <section aria-label="Detalle del cierre" className="space-y-3 border-b border-[var(--border)] bg-[var(--bg)] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 ref={heading} tabIndex={-1} className="text-[15px] font-bold">
            {branchLabel(cash.sucursal)} · <time dateTime={cash.fecha}>{formatCashDate(cash.fecha)}</time>
          </h3>
          <p className="text-[13px] text-[var(--text-2)]">{cashStateLabel[cash.estado]}</p>
          {cash.solicitud && (
            <p className="text-[13px] font-semibold text-[var(--brand-navy)]">Solicitud pendiente de {cashRequestLabel[cash.solicitud]}</p>
          )}
        </div>
        <button type="button" className={secondaryButton} onClick={close}>Cerrar detalle</button>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-[13px] [overflow-wrap:anywhere] sm:grid-cols-4">
        {cashPayments.map(({ name, label }) => (
          <div key={name}><dt className="text-[var(--text-2)]">{label}</dt><dd className="font-semibold">{cashCurrency.format(cash[name])}</dd></div>
        ))}
        <div><dt className="text-[var(--text-2)]">Total ventas</dt><dd className="font-bold text-[var(--brand-navy)]">{cashCurrency.format(cash.totalVentas)}</dd></div>
        <div><dt className="text-[var(--text-2)]">Responsable</dt><dd>{cash.responsable}</dd></div>
        <div><dt className="text-[var(--text-2)]">Registrado por</dt><dd>{cash.creadoPor}</dd></div>
        <div>
          <dt className="text-[var(--text-2)]">Registro</dt>
          <dd><time dateTime={cash.creadoEn}>{cashTimestamp.format(new Date(cash.creadoEn))}</time></dd>
        </div>
        {cash.actualizadoEn !== cash.creadoEn && (
          <div>
            <dt className="text-[var(--text-2)]">Última actualización</dt>
            <dd><time dateTime={cash.actualizadoEn}>{cashTimestamp.format(new Date(cash.actualizadoEn))}</time></dd>
          </div>
        )}
      </dl>
      {action ? (
        <ActionForm key={action} action={action} cash={cash} scope={scope} today={today}
          cancel={cancelAction} reload={reload} onChanged={onChanged} />
      ) : options.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {options.map((option) => (
            <button key={option} type="button" className={secondaryButton} onClick={() => setAction(option)}>{cashActions[option].label}</button>
          ))}
        </div>
      )}
    </section>
  );
}
