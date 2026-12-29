import { ArrowRightLeft, LoaderCircle } from 'lucide-react';
import React, { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { RECORDS_BRANCHES, type InvoiceRecord, type RecordsBranch } from '@/lib/gestion-locales/invoice-contract';
import { isCalendarDate } from '@/lib/gestion-locales/invoice-input';
import {
  MAX_TRANSFER_OBSERVATION, TRANSFER_API_PATH, type TransferRecord,
} from '@/lib/gestion-locales/transfer-contract';
import { Field, type FieldErrors } from '../facturas/InvoiceFields';
import { branchLabel, controlClass, panelClass, primaryButton, type InvoiceScope } from '../facturas/invoice-ui';
import TransferInvoicePicker from './TransferInvoicePicker';
import { TransferAlert, typeLabel } from './transfer-ui';

export default function TransferForm({ scope, onCreated }: { scope: InvoiceScope; onCreated: () => void }) {
  const formRef = useRef<HTMLFormElement>(null);
  const request = useRef<{ fingerprint: string; id: string }>(null);
  const submitting = useRef(false);
  const observationId = useId();
  const fixedOrigin = scope.role === 'local' ? scope.branch : '';
  const [chosenOrigin, setChosenOrigin] = useState<RecordsBranch | ''>('');
  const origin = fixedOrigin || chosenOrigin;
  const [destination, setDestination] = useState<RecordsBranch | ''>('');
  const [type, setType] = useState<TransferRecord['tipo'] | ''>('');
  const [invoice, setInvoice] = useState<InvoiceRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>();
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string }>();

  useEffect(() => {
    if (errors) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const values = new FormData(event.currentTarget);
    const amount = Number(values.get('monto'));
    const date = String(values.get('fechaImputacion') ?? '');
    const observation = String(values.get('observacion') ?? '').trim();
    const invalid: FieldErrors = {};
    if (!type) invalid.tipo = 'Elige el tipo de traspaso.';
    if (!origin) invalid.origen = 'Elige el local de origen.';
    if (!destination || origin === destination) invalid.destino = 'Elige un destino distinto del origen.';
    if (!Number.isSafeInteger(amount) || amount < 1) invalid.monto = 'Ingresa un monto entero mayor que cero.';
    if (!isCalendarDate(date)) invalid.fechaImputacion = 'Ingresa una fecha de imputación válida.';
    if (type === 'factura' && !invoice) invalid.facturaId = 'Elige una factura del local de origen.';
    if (type === 'interno' && !observation) invalid.observacion = 'Explica el motivo del traspaso interno.';
    if (Object.keys(invalid).length) {
      setErrors(invalid);
      setFeedback({ kind: 'error', message: 'Revisa los campos indicados.' });
      return;
    }

    submitting.current = true;
    setSaving(true);
    setErrors(undefined);
    setFeedback(undefined);
    const payload = {
      tipo: type, origen: origin, destino: destination, monto: amount, fechaImputacion: date,
      ...(type === 'factura' && invoice ? { facturaId: invoice.id } : {}),
      ...(observation ? { observacion: observation } : {}),
    };
    const fallback = 'No se pudo confirmar el registro. Reintenta con los mismos datos.';
    try {
      const fingerprint = JSON.stringify(payload);
      if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, id: crypto.randomUUID() };
      const response = await fetch(TRANSFER_API_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, requestId: request.current.id }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || typeof body?.id !== 'string') {
        setFeedback({ kind: 'error', message: body?.message || fallback });
        return;
      }
      request.current = null;
      formRef.current?.reset();
      setChosenOrigin('');
      setDestination('');
      setType('');
      setInvoice(null);
      setFeedback({ kind: 'success', message: 'Traspaso registrado.' });
      onCreated();
    } catch {
      setFeedback({ kind: 'error', message: fallback });
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="transfer-create-title" className={panelClass}>
      <div className="flex items-start gap-3 border-b border-[var(--border-2)] px-4 py-4 sm:px-5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[var(--active-bg)] text-[var(--brand-navy)]">
          <ArrowRightLeft aria-hidden="true" className="size-[18px]" />
        </span>
        <div>
          <h2 id="transfer-create-title" className="text-[15px] font-bold">Nuevo traspaso</h2>
          <p className="mt-0.5 text-[13px] text-[var(--text-2)]">Redistribuye un gasto entre locales. El ajuste se aplica al confirmar el traspaso.</p>
        </div>
      </div>
      <form ref={formRef} onSubmit={submit} noValidate className="p-4 sm:p-5"
        onChange={() => { setErrors(undefined); setFeedback(undefined); }}
      >
        <p className="mb-3 text-[13px] text-[var(--text-2)]">* Campos obligatorios</p>
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field name="tipo" label="Tipo de traspaso" errors={errors} required selection={{
              value: type,
              onChange: (event) => {
                setType(event.target.value as typeof type);
                setInvoice(null);
              },
            }}>
              <option value="">Elige el tipo</option>
              <option value="factura">{typeLabel.factura}</option>
              <option value="interno">{typeLabel.interno}</option>
            </Field>
            {fixedOrigin ? (
              <dl>
                <dt className="mb-1.5 text-[13px] font-semibold">Origen</dt>
                <dd className="flex min-h-11 items-center rounded-xl border border-[var(--border-2)] bg-[var(--hover)] px-3 text-sm font-medium">
                  {branchLabel(fixedOrigin)}
                </dd>
              </dl>
            ) : (
              <Field name="origen" label="Origen" errors={errors} required selection={{
                value: chosenOrigin,
                onChange: (event) => {
                  const next = event.target.value as typeof chosenOrigin;
                  setChosenOrigin(next);
                  setInvoice(null);
                  if (next === destination) setDestination('');
                },
              }}>
                <option value="">Elige el origen</option>
                {RECORDS_BRANCHES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </Field>
            )}
            <Field name="destino" label="Destino" errors={errors} required selection={{
              value: destination, onChange: (event) => setDestination(event.target.value as typeof destination),
            }}>
              <option value="">Elige el destino</option>
              {RECORDS_BRANCHES.filter(({ id }) => id !== origin).map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </Field>
            <Field name="monto" label="Monto (CLP)" type="number" errors={errors} required />
            <Field name="fechaImputacion" label="Fecha de imputación" type="date" errors={errors} required />
          </div>
          {type === 'factura' && (origin ? (
            <TransferInvoicePicker key={origin} origin={origin} selected={invoice} select={setInvoice} errors={errors} />
          ) : (
            <p className="text-sm text-[var(--text-2)]">Elige el origen para consultar sus facturas de gasto.</p>
          ))}
          {type && (
            <div>
              <div className="mb-1.5 text-[13px] font-semibold">
                <label htmlFor={observationId}>Observación</label>
                {type === 'interno' && <span aria-hidden="true" className="ml-1 text-[var(--text-2)]">*</span>}
              </div>
              <textarea id={observationId} name="observacion" className={controlClass}
                rows={2} maxLength={MAX_TRANSFER_OBSERVATION} required={type === 'interno'}
                aria-invalid={Boolean(errors?.observacion) || undefined}
                aria-describedby={errors?.observacion ? `${observationId}-error` : undefined}
              />
              {errors?.observacion && <p id={`${observationId}-error`} className="mt-1 text-[13px] text-[var(--risk-text)]">{errors.observacion}</p>}
            </div>
          )}
        </fieldset>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            {feedback?.kind === 'error' && <TransferAlert>{feedback.message}</TransferAlert>}
            {feedback?.kind === 'success' && <p role="status" className="text-sm font-semibold text-[var(--brand-navy)]">{feedback.message}</p>}
          </div>
          <button type="submit" disabled={saving} className={`ml-auto inline-flex items-center gap-2 ${primaryButton}`}>
            {saving && <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />}
            {saving ? 'Registrando…' : 'Registrar traspaso'}
          </button>
        </div>
      </form>
    </section>
  );
}
