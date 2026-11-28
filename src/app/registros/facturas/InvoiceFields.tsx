import { ChevronDown } from 'lucide-react';
import React, { useId } from 'react';
import { INVOICE_PAYMENT_METHODS, type InvoiceRecord } from '@/lib/gestion-locales/invoice-contract';
import { INVOICE_TEXT_LIMITS } from '@/lib/gestion-locales/invoice-input';
import CatalogoSelect from '../CatalogoSelect';
import { controlClass, focusClass } from './invoice-ui';

export type FieldErrors = Partial<Record<string, string>>;

type FieldProps = {
  name: string;
  label: string;
  errors?: FieldErrors;
  className?: string;
  required?: boolean;
  maxLength?: number;
  children?: React.ReactNode;
  initialValue?: string | number | null;
  selection?: { value: string; onChange: React.ChangeEventHandler<HTMLSelectElement> };
  type?: 'text' | 'date' | 'number';
  hint?: string;
  /** Deja escribir solo dígitos. No se usa type="number": esos campos aceptan
   *  notación científica, y "1e5" se convertiría en 100000 en silencio. */
  digits?: boolean;
};

export function Field({ name, label, errors, className = '', required, maxLength, children, initialValue, selection, type = 'text', hint, digits }: FieldProps) {
  const id = useId();
  const error = errors?.[name];
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ');
  const props = {
    id,
    name,
    required,
    className: controlClass,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedBy || undefined,
  };

  return (
    <div className={`min-w-0 ${className}`}>
      <div className="mb-1.5 text-[13px] font-semibold">
        <label htmlFor={id}>{label}</label>
        {required && <span aria-hidden="true" className="ml-1 text-[var(--text-2)]">*</span>}
      </div>
      {children ? <select {...props} {...(selection ?? { defaultValue: initialValue ?? '' })}>{children}</select> : (
        <input
          {...props}
          type={digits ? 'text' : type}
          defaultValue={initialValue ?? undefined}
          maxLength={maxLength}
          {...(digits ? {
            inputMode: 'numeric' as const,
            autoComplete: 'off',
            // Se descarta al escribir y al pegar, no solo con el teclado.
            onInput: (event: React.FormEvent<HTMLInputElement>) => {
              const input = event.currentTarget;
              const limpio = input.value.replace(/\D/g, '');
              if (input.value !== limpio) input.value = limpio;
            },
          } : {})}
          {...(!digits && type === 'number' ? { min: 1, step: 1, inputMode: 'numeric' as const } : {})}
        />
      )}
      {hint && <p id={`${id}-hint`} className="mt-1 text-[12px] text-[var(--text-2)]">{hint}</p>}
      {error && <p id={`${id}-error`} className="mt-1 text-[13px] text-[var(--risk-text)]">{error}</p>}
    </div>
  );
}

/** Fecha local en YYYY-MM-DD. No se usa toISOString(): devuelve UTC y en Chile
 *  adelanta un día desde las 21:00. */
function hoyLocal() {
  const now = new Date();
  const mes = String(now.getMonth() + 1).padStart(2, '0');
  const dia = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${mes}-${dia}`;
}

export function InvoiceFields({
  invoice, errors, paymentMethod, setPaymentMethod, branchField,
}: {
  invoice?: InvoiceRecord;
  errors?: FieldErrors;
  paymentMethod: string;
  setPaymentMethod: (value: string) => void;
  branchField?: React.ReactNode;
}) {
  return (
    <>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 xl:grid-cols-4">
        {branchField}
        <Field name="fecha" label="Fecha de ingreso" type="date" errors={errors} initialValue={invoice?.fecha ?? hoyLocal()} required
          hint="Cuando llega el producto." />
        <Field name="fechaEmision" label="Fecha de vencimiento" type="date" errors={errors} initialValue={invoice?.fechaEmision} required
          hint="Define el mes financiero." />
        <div className={branchField ? 'xl:col-span-2' : ''}>
          <CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor"
            initialValue={invoice?.proveedor} required errors={errors} />
        </div>
        <Field name="totalFactura" label="Total factura (CLP)" digits errors={errors} initialValue={invoice?.totalFactura} required />
        <Field name="numeroFactura" label="Número de factura" errors={errors} maxLength={INVOICE_TEXT_LIMITS.numeroFactura} initialValue={invoice?.numeroFactura} />
        <Field name="medioPago" label="Medio de pago" errors={errors} selection={{ value: paymentMethod, onChange: (event) => setPaymentMethod(event.target.value) }}>
          <option value="">Sin definir</option>
          {INVOICE_PAYMENT_METHODS.map((method) => <option key={method} value={method}>{method}</option>)}
        </Field>
        {paymentMethod === 'Cheque' && <Field name="numeroCheque" label="Número de cheque" digits errors={errors} maxLength={INVOICE_TEXT_LIMITS.numeroCheque} initialValue={invoice?.numeroCheque} required />}
      </div>
      <details className="group rounded-xl border border-[var(--border-2)]">
        <summary className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-3 text-[13px] font-semibold text-[var(--brand-navy)] [&::-webkit-details-marker]:hidden ${focusClass}`}>
          Información adicional (opcional)
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
        </summary>
        <div className="border-t border-[var(--border-2)] p-3">
          <Field name="informacionPago" label="Información de pago" errors={errors} maxLength={INVOICE_TEXT_LIMITS.informacionPago} initialValue={invoice?.informacionPago} />
        </div>
      </details>
    </>
  );
}
