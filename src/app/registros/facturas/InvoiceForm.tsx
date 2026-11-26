import { AlertCircle, CheckCircle2, ChevronDown, FilePlus2, LoaderCircle, Save } from 'lucide-react';
import React, { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  INVOICE_API_PATH, INVOICE_PAYMENT_METHODS, RECORDS_BRANCHES, type InvoiceRecord,
} from '@/lib/gestion-locales/invoice-contract';
import { INVOICE_TEXT_LIMITS, validateInvoiceInput } from '@/lib/gestion-locales/invoice-input';
import { branchLabel, controlClass, errorClass, focusClass, panelClass, type InvoiceScope } from './invoice-ui';

type FieldErrors = Partial<Record<string, string>>;
type Feedback = { kind: 'error'; message: string; errors?: FieldErrors } | { kind: 'success'; message: string };
type InvoiceResponse = { factura?: InvoiceRecord; message?: string; errors?: FieldErrors; code?: string };

type FieldProps = {
  name: string;
  label: string;
  errors?: FieldErrors;
  className?: string;
  required?: boolean;
  maxLength?: number;
  children?: React.ReactNode;
  selection?: { value: string; onChange: React.ChangeEventHandler<HTMLSelectElement> };
  type?: 'text' | 'date' | 'number';
};

function Field({ name, label, errors, className = '', required, maxLength, children, selection, type = 'text' }: FieldProps) {
  const id = useId();
  const error = errors?.[name];
  const props = {
    id,
    name,
    required,
    className: controlClass,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? `${id}-error` : undefined,
  };

  return (
    <div className={`min-w-0 ${className}`}>
      <div className="mb-1.5 text-[13px] font-semibold">
        <label htmlFor={id}>{label}</label>
        {required && <span aria-hidden="true" className="ml-1 text-[var(--text-2)]">*</span>}
      </div>
      {children ? <select {...props} {...(selection ?? { defaultValue: '' })}>{children}</select> : (
        <input {...props} type={type} maxLength={maxLength} {...(type === 'number' ? { min: 1, step: 1, inputMode: 'numeric' } : {})} />
      )}
      {error && <p id={`${id}-error`} className="mt-1 text-[13px] text-[var(--risk-text)]">{error}</p>}
    </div>
  );
}

export default function InvoiceForm({ scope, refreshHistory }: { scope: InvoiceScope; refreshHistory: () => void }) {
  const formRef = useRef<HTMLFormElement>(null);
  const requestId = useRef<string | null>(null);
  const submitting = useRef(false);
  const [saving, setSaving] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const errors = feedback?.kind === 'error' ? feedback.errors : undefined;

  useEffect(() => {
    if (!errors || !formRef.current) return;
    const field = formRef.current.querySelector<HTMLElement>('[aria-invalid="true"]');
    const details = field?.closest('details');
    if (details) details.open = true;
    field?.focus();
  }, [errors]);

  function handleChange() {
    requestId.current = null;
    setFeedback(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;

    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const input = { ...values, totalFactura: Number(values.totalFactura) };
    const validation = validateInvoiceInput(input);
    const fieldErrors: FieldErrors = validation.ok ? {} : { ...validation.errors };
    if (scope.role === 'admin' && !RECORDS_BRANCHES.some(({ id }) => id === values.sucursal)) {
      fieldErrors.sucursal = 'Elige la sucursal de la factura.';
    }
    if (Object.keys(fieldErrors).length) {
      setFeedback({ kind: 'error', message: 'Revisa los campos indicados.', errors: fieldErrors });
      return;
    }

    submitting.current = true;
    setSaving(true);
    setFeedback(null);
    try {
      requestId.current ??= crypto.randomUUID();
      const response = await fetch(INVOICE_API_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...input, requestId: requestId.current }),
      });
      const body: InvoiceResponse | null = await response.json().catch(() => null);
      if (!response.ok || !body?.factura) {
        const duplicate = body?.code === 'duplicate';
        setFeedback({
          kind: 'error',
          message: body?.message || (duplicate
            ? 'Ya existe una factura con los mismos datos.'
            : 'No se pudo confirmar el guardado. Reintenta sin modificar los datos.'),
          errors: body?.errors,
        });
        if (duplicate) refreshHistory();
        return;
      }

      requestId.current = null;
      form.reset();
      setPaymentMethod('');
      setFeedback({ kind: 'success', message: `Factura guardada en ${branchLabel(body.factura.sucursal)}.` });
      refreshHistory();
    } catch {
      setFeedback({ kind: 'error', message: 'No se pudo confirmar el guardado. Reintenta sin modificar los datos.' });
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="invoice-create-title" className={panelClass}>
      <div className="flex items-start gap-3 border-b border-[var(--border-2)] px-4 py-4 sm:px-5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[var(--active-bg)] text-[var(--brand-navy)]">
          <FilePlus2 aria-hidden="true" className="size-[18px]" />
        </span>
        <div>
          <h2 id="invoice-create-title" className="text-[15px] font-bold">Registrar factura</h2>
          {scope.role === 'local' && (
            <p className="mt-0.5 text-[13px] text-[var(--text-2)]">Sucursal asignada · {branchLabel(scope.branch)}</p>
          )}
        </div>
      </div>
      <form ref={formRef} onChange={handleChange} onSubmit={handleSubmit} noValidate className="px-4 py-4 sm:px-5 sm:py-5">
        <p className="mb-3 text-[13px] text-[var(--text-2)]">* Campos obligatorios</p>
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 xl:grid-cols-4">
            {scope.role === 'admin' && (
              <Field name="sucursal" label="Sucursal" errors={errors} required>
                <option value="" disabled>Elige una sucursal</option>
                {RECORDS_BRANCHES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </Field>
            )}
            <Field name="fecha" label="Fecha del registro" type="date" errors={errors} required />
            <Field name="fechaEmision" label="Fecha de emisión" type="date" errors={errors} required />
            <Field name="tipo" label="Tipo" errors={errors} required>
              <option value="" disabled>Elige un tipo</option>
              <option value="GASTO">Gasto</option>
              <option value="INGRESO">Ingreso</option>
            </Field>
            <Field name="proveedor" label="Proveedor o emisor" errors={errors} maxLength={INVOICE_TEXT_LIMITS.proveedor} required className={scope.role === 'admin' ? 'xl:col-span-2' : ''} />
            <Field name="totalFactura" label="Total factura (CLP)" type="number" errors={errors} required />
            <Field name="numeroFactura" label="Número de factura" errors={errors} maxLength={INVOICE_TEXT_LIMITS.numeroFactura} />
            <Field
              name="medioPago"
              label="Medio de pago"
              errors={errors}
              selection={{ value: paymentMethod, onChange: (event) => setPaymentMethod(event.target.value) }}
            >
              <option value="">Sin definir</option>
              {INVOICE_PAYMENT_METHODS.map((method) => <option key={method} value={method}>{method}</option>)}
            </Field>
            {paymentMethod === 'Cheque' && (
              <Field name="numeroCheque" label="Número de cheque" errors={errors} maxLength={INVOICE_TEXT_LIMITS.numeroCheque} required />
            )}
          </div>
          <details className="group rounded-xl border border-[var(--border-2)]">
            <summary className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-3 text-[13px] font-semibold text-[var(--brand-navy)] [&::-webkit-details-marker]:hidden ${focusClass}`}>
              Información adicional (opcional)
              <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
            </summary>
            <div className="border-t border-[var(--border-2)] p-3">
              <Field name="informacionPago" label="Información de pago" errors={errors} maxLength={INVOICE_TEXT_LIMITS.informacionPago} />
            </div>
          </details>
        </fieldset>
        <div className="mt-4 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            {feedback?.kind === 'error' && (
              <p role="alert" className={errorClass}>
                <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                {feedback.message}
              </p>
            )}
            <div role="status">
              {feedback?.kind === 'success' && (
                <p className="flex items-start gap-2 text-sm font-semibold text-[var(--brand-navy)]">
                  <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  {feedback.message}
                </p>
              )}
            </div>
          </div>
          <button
            type="submit"
            disabled={saving}
            className={`inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[var(--brand-navy)] px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--brand-navy-dark)] disabled:cursor-not-allowed disabled:opacity-70 ${focusClass}`}
          >
            {saving ? <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : <Save aria-hidden="true" className="size-4" />}
            {saving ? 'Guardando…' : 'Guardar factura'}
          </button>
        </div>
      </form>
    </section>
  );
}
