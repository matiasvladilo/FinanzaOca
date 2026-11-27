import React from 'react';
import type { MermaFields } from '@/lib/gestion-locales/merma-contract';
import { Field, type FieldErrors } from '../facturas/InvoiceFields';

export default function MermaInputs({ errors, today, initial, branchField }: {
  errors?: FieldErrors;
  today: string;
  initial?: MermaFields;
  branchField?: React.ReactNode;
}) {
  return (
    <div className={`grid gap-3 sm:grid-cols-2 ${branchField ? 'xl:grid-cols-3' : ''}`}>
      {branchField}
      <Field name="fecha" label="Fecha de merma" type="date" initialValue={initial?.fecha ?? today} errors={errors} required />
      <Field name="monto" label="Monto (CLP)" type="number" initialValue={initial?.monto} errors={errors} required />
      <Field name="producto" label="Producto o descripción" initialValue={initial?.producto} errors={errors} required
        className={branchField ? 'xl:col-span-2' : undefined} />
      <Field name="tipo" label="Tipo de merma" initialValue={initial?.tipo} errors={errors} required />
    </div>
  );
}
