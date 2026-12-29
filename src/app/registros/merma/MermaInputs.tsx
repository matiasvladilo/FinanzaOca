'use client';

import React, { useState } from 'react';
import type { MermaFields } from '@/lib/gestion-locales/merma-contract';
import CatalogoSelect from '../CatalogoSelect';
import { Field, type FieldErrors } from '../facturas/InvoiceFields';

/** En la merma corporativa la columna producto no lleva un producto sino a
 *  quién se lo llevó, así que el campo cambia de catálogo y de etiqueta. */
function esCorporativo(tipo: string) {
  return tipo.trim().toLowerCase().startsWith('corporativ');
}

export default function MermaInputs({ errors, today, initial, branchField }: {
  errors?: FieldErrors;
  today: string;
  initial?: MermaFields;
  branchField?: React.ReactNode;
}) {
  const [tipo, setTipo] = useState(initial?.tipo ?? '');
  const corporativo = esCorporativo(tipo);

  return (
    <div className={`grid gap-3 sm:grid-cols-2 ${branchField ? 'xl:grid-cols-3' : ''}`}>
      {branchField}
      <Field name="fecha" label="Fecha de merma" type="date" initialValue={initial?.fecha ?? today} errors={errors} required />
      <Field name="monto" label="Monto (CLP)" digits initialValue={initial?.monto} errors={errors} required />
      <div className={branchField ? 'xl:col-span-2' : undefined}>
        {corporativo ? (
          <CatalogoSelect
            catalogo="persona_retiro"
            name="producto"
            label="Persona que retiró"
            initialValue={initial?.producto}
            required
            errors={errors}
          />
        ) : (
          <CatalogoSelect
            catalogo="producto_merma"
            name="producto"
            label="Producto o descripción"
            initialValue={initial?.producto}
            required
            errors={errors}
            filtrarPorTipo={tipo}
          />
        )}
      </div>
      <CatalogoSelect
        catalogo="tipo_merma"
        name="tipo"
        label="Tipo de merma"
        initialValue={initial?.tipo}
        required
        errors={errors}
        onValueChange={setTipo}
      />
    </div>
  );
}
