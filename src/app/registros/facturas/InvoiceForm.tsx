import { AlertCircle, CheckCircle2, FilePlus2, LoaderCircle, Save } from 'lucide-react';
import React, { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { INVOICE_API_PATH, RECORDS_BRANCHES, type InvoiceRecord } from '@/lib/gestion-locales/invoice-contract';
import { validateInvoiceInput } from '@/lib/gestion-locales/invoice-input';
import { Field, InvoiceFields, type FieldErrors } from './InvoiceFields';
import { branchLabel, errorClass, focusClass, panelClass, type InvoiceScope } from './invoice-ui';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Devuelve el aviso si el vencimiento no cae en el mes calendario actual.
 *  Se mira el vencimiento y no la fecha de ingreso porque es el que define el
 *  mes financiero: equivocarse ahí manda el gasto a otro mes. */
function avisoFueraDeMes(fechaEmision: string) {
  const now = new Date();
  const [anio, mes] = fechaEmision.split('-').map(Number);
  if (!anio || !mes || (anio === now.getFullYear() && mes === now.getMonth() + 1)) return null;
  return `Esta factura vence en ${MESES[mes - 1]} de ${anio} y estamos en ${MESES[now.getMonth()]} de ${now.getFullYear()}.`;
}

type Feedback = { kind: 'error'; message: string; errors?: FieldErrors } | { kind: 'success'; message: string };
type InvoiceResponse = { factura?: InvoiceRecord; message?: string; errors?: FieldErrors; code?: string };

export default function InvoiceForm({ scope, refreshHistory, reviewAction }: {
  scope: InvoiceScope;
  refreshHistory: () => void;
  reviewAction: ReactNode;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const requestId = useRef<string | null>(null);
  const submitting = useRef(false);
  const [saving, setSaving] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [outOfMonth, setOutOfMonth] = useState<string | null>(null);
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
    // Una confirmación no debe quedar pegada de un intento anterior.
    setOutOfMonth(null);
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

    const aviso = typeof values.fechaEmision === 'string' ? avisoFueraDeMes(values.fechaEmision) : null;
    if (aviso && outOfMonth !== aviso) {
      setOutOfMonth(aviso);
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
      setOutOfMonth(null);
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
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-2)] px-4 py-4 sm:px-5">
        <div className="flex items-start gap-3">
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
        {reviewAction}
      </div>
      <form ref={formRef} onChange={handleChange} onSubmit={handleSubmit} noValidate className="px-4 py-4 sm:px-5 sm:py-5">
        <p className="mb-3 text-[13px] text-[var(--text-2)]">* Campos obligatorios</p>
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          <InvoiceFields
            errors={errors}
            paymentMethod={paymentMethod}
            setPaymentMethod={setPaymentMethod}
            branchField={scope.role === 'admin' ? (
              <Field name="sucursal" label="Sucursal" errors={errors} required>
                <option value="" disabled>Elige una sucursal</option>
                {RECORDS_BRANCHES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </Field>
            ) : undefined}
          />
        </fieldset>
        <div className="mt-4 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            {outOfMonth && (
              <p role="alert" className={errorClass}>
                <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                {outOfMonth} Revisá la fecha o confirmá para guardarla igual.
              </p>
            )}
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
            {saving ? 'Guardando…' : outOfMonth ? 'Confirmar y guardar' : 'Guardar factura'}
          </button>
        </div>
      </form>
    </section>
  );
}
