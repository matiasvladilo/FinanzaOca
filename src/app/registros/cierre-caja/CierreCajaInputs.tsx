import React, { useId, type InputHTMLAttributes } from 'react';
import { CASH_FIRST_DATE } from '@/lib/gestion-locales/cash-contract';
import type { FieldErrors } from '../facturas/InvoiceFields';
import { controlClass } from '../facturas/invoice-ui';
import { cashCurrency, cashPayments, cashTotal, type PaymentValues } from './cash-ui';

function CashInput({ label, error, ...props }: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  error?: string;
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label className="mb-1.5 block text-[13px] font-semibold" htmlFor={id}>{label}</label>
      <input {...props} id={id} className={controlClass} aria-invalid={error ? true : undefined}
        aria-describedby={error ? id + '-error' : undefined} />
      {error && <p id={id + '-error'} className="mt-1 text-[13px] text-[var(--risk-text)]">{error}</p>}
    </div>
  );
}

export default function CierreCajaInputs({ today, date, responsible, values, onChange, errors, branchField }: {
  today: string;
  date: string;
  responsible: string;
  values: PaymentValues;
  onChange: (values: PaymentValues) => void;
  errors?: FieldErrors;
  branchField?: React.ReactNode;
}) {
  return (
    <>
      <div className={`grid gap-3 sm:grid-cols-2 ${branchField ? 'lg:grid-cols-3' : ''}`}>
        {branchField}
        <CashInput name="fecha" label="Fecha del cierre" type="date" required defaultValue={date}
          min={CASH_FIRST_DATE} max={today} error={errors?.fecha} />
        <CashInput name="responsable" label="Responsable" type="text" required defaultValue={responsible}
          error={errors?.responsable} />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {cashPayments.map(({ name, label }) => (
          <CashInput key={name} name={name} label={label + ' (CLP)'} type="number" min={0} step={1}
            max={Number.MAX_SAFE_INTEGER} required inputMode="numeric" error={errors?.[name]} value={values[name]}
            onChange={(event) => onChange({ ...values, [name]: event.target.value })}
            // Los campos parten en 0 para admitir un día sin ventas sin escribir
            // nada. Al enfocarlos se selecciona el contenido: así el primer
            // dígito reemplaza ese 0 en vez de quedar pegado como «04735».
            onFocus={(event) => event.target.select()} />
        ))}
      </div>
    </>
  );
}

export function CashTotal({ values }: { values: PaymentValues }) {
  const total = cashTotal(values);
  return (
    <output className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 rounded-xl bg-[var(--active-bg)] px-3 py-2 text-[var(--brand-navy)]">
      <span className="text-[13px] font-semibold">Total ventas</span>
      <span className="break-all text-[22px] font-bold tabular-nums">
        {Number.isSafeInteger(total) ? cashCurrency.format(total) : '—'}
      </span>
    </output>
  );
}
