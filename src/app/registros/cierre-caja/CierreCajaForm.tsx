import { AlertCircle, CheckCircle2, ClipboardList, LoaderCircle, Store } from 'lucide-react';
import React, { useEffect, useRef, useState, type FormEvent } from 'react';
import { CASH_API_PATH, type CashDraft } from '@/lib/gestion-locales/cash-contract';
import { RECORDS_BRANCHES, type RecordsBranch } from '@/lib/gestion-locales/invoice-contract';
import { Field, type FieldErrors } from '../facturas/InvoiceFields';
import { branchLabel, errorClass, panelClass, primaryButton, type InvoiceScope } from '../facturas/invoice-ui';
import CierreCajaInputs, { CashTotal } from './CierreCajaInputs';
import { readCashFields } from './cash-ui';

const initialPayments = { efectivo: '0', tarjetas: '0', transferencias: '0' };

export default function CierreCajaForm({ scope, username, today, onSaved }: {
  scope: InvoiceScope;
  username: string;
  today: string;
  onSaved: (branch: RecordsBranch, date: string) => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const submitting = useRef(false);
  const request = useRef<{ fingerprint: string; id: string } | null>(null);
  const [values, setValues] = useState(initialPayments);
  const [errors, setErrors] = useState<FieldErrors>();
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string }>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (errors) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const formValues = new FormData(event.currentTarget);
    const branch = scope.role === 'local'
      ? scope.branch
      : RECORDS_BRANCHES.find(({ id }) => id === formValues.get('sucursal'))?.id;
    const { fields, errors: invalid } = readCashFields(formValues, today);
    if (!branch) invalid.sucursal = 'Elige una sucursal.';
    if (!branch || Object.keys(invalid).length) {
      setErrors(invalid);
      setFeedback({ kind: 'error', message: 'Revisa los campos indicados.' });
      return;
    }

    submitting.current = true;
    setSaving(true);
    setErrors(undefined);
    setFeedback(undefined);
    const payload = {
      ...(scope.role === 'admin' ? { sucursal: branch } : {}), ...fields,
    };
    const fallback = 'No se pudo confirmar el cierre. Reintenta con los mismos datos.';
    try {
      const fingerprint = JSON.stringify(payload);
      if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, id: crypto.randomUUID() };
      const draft: Omit<CashDraft, 'sucursal'> & { sucursal?: RecordsBranch } = { ...payload, requestId: request.current.id };
      const response = await fetch(CASH_API_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || typeof body?.id !== 'string') {
        setErrors(body?.errors);
        setFeedback({ kind: 'error', message: body?.message || fallback });
        return;
      }
      request.current = null;
      form.current?.reset();
      setValues(initialPayments);
      setFeedback({ kind: 'success', message: `Cierre guardado en ${branchLabel(branch)}.` });
      onSaved(branch, fields.fecha);
    } catch {
      setFeedback({ kind: 'error', message: fallback });
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="cash-form-title" className={panelClass}>
      <div className="flex items-start gap-3 border-b border-[var(--border)] px-4 py-4 sm:px-5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[var(--active-bg)] text-[var(--brand-navy)]">
          <ClipboardList aria-hidden="true" className="size-[18px]" />
        </span>
        <div>
          <h2 id="cash-form-title" className="text-[15px] font-bold">Registrar cierre</h2>
          <p className="mt-0.5 text-[13px] text-[var(--text-2)]">Registra las ventas del día por medio de pago. Se permite un cierre por fecha y sucursal.</p>
        </div>
      </div>
      <form ref={form} noValidate onSubmit={save} className="space-y-4 p-4 sm:p-5"
        onChange={() => { setErrors(undefined); setFeedback(undefined); }}>
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          <CierreCajaInputs today={today} date={today} responsible={username} errors={errors}
            values={values} onChange={setValues} branchField={scope.role === 'admin' ? (
              <Field name="sucursal" label="Sucursal" errors={errors} required>
                <option value="">Elige una sucursal</option>
                {RECORDS_BRANCHES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </Field>
            ) : (
              <div className="min-w-0">
                <p className="mb-1.5 text-[13px] font-semibold">Sucursal asignada</p>
                <p className="flex min-h-11 items-center gap-2 rounded-xl bg-[var(--hover)] px-3 py-2 text-sm font-medium">
                  <Store aria-hidden="true" className="size-4 shrink-0 text-[var(--brand-navy)]" />
                  {branchLabel(scope.branch)}
                </p>
              </div>
            )} />
          {feedback && (
            <p role={feedback.kind === 'error' ? 'alert' : 'status'} className={feedback.kind === 'error'
              ? errorClass
              : 'flex items-start gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3.5 py-3 text-sm font-semibold text-[var(--brand-navy)]'}>
              {feedback.kind === 'error'
                ? <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                : <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
              {feedback.message}
            </p>
          )}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CashTotal values={values} />
            <button type="submit" className={`${primaryButton} inline-flex shrink-0 items-center justify-center gap-2`}>
              {saving && <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />}
              {saving ? 'Guardando…' : 'Guardar cierre'}
            </button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}
