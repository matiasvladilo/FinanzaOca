import { Filter } from 'lucide-react';
import React from 'react';
import type { AdminView } from '@/lib/gestion-locales/admin-contract';
import { RECORDS_BRANCHES } from '@/lib/gestion-locales/invoice-contract';
import CatalogoSelect from '../CatalogoSelect';
import { cashStateLabel } from '../cierre-caja/cash-ui';
import { controlClass, panelClass, primaryButton, secondaryButton } from '../facturas/invoice-ui';
import { statusLabel } from '../merma/merma-ui';

type FilterName = 'sucursal' | 'modulo' | 'campoFecha' | 'desde' | 'hasta' | 'estado' | 'proveedor' | 'numero' | 'monto' | 'consolidacion' | 'cheque' | 'tipo' | 'producto' | 'origen' | 'destino';
export type AdminFilterValues = Partial<Record<FilterName, string>>;

type Option = { id: string; label: string };
type Field = {
  name: FilterName;
  label: string;
  options?: readonly Option[];
  allLabel?: string;
  type?: 'date' | 'text';
};

const branch: Field = { name: 'sucursal', label: 'Sucursal', options: RECORDS_BRANCHES, allLabel: 'Todas las sucursales' };
const from: Field = { name: 'desde', label: 'Desde', type: 'date' };
const to: Field = { name: 'hasta', label: 'Hasta', type: 'date' };
const regularStatus: Field = {
  name: 'estado', label: 'Estado', allLabel: 'Todos los estados',
  options: Object.entries(statusLabel).map(([id, label]) => ({ id, label })),
};
const fields: Record<AdminView, Field[]> = {
  'por-revisar': [
    branch,
    { name: 'modulo', label: 'Módulo', allLabel: 'Todos los módulos', options: [
      { id: 'facturas', label: 'Facturas' }, { id: 'cierre-caja', label: 'Cierres de caja' }, { id: 'merma', label: 'Merma' },
    ] },
    { ...from, label: 'Solicitud desde' }, { ...to, label: 'Solicitud hasta' },
  ],
  facturas: [
    branch, regularStatus,
    { name: 'consolidacion', label: 'Consolidación bancaria', allLabel: 'Todas', options: [
      { id: 'no', label: 'Sin consolidar' }, { id: 'si', label: 'Consolidadas' },
    ] },
    { name: 'campoFecha', label: 'Filtrar fecha por', options: [
      { id: 'vencimiento', label: 'Vencimiento' }, { id: 'ingreso', label: 'Ingreso' },
    ] },
    from, to,
    { name: 'proveedor', label: 'Proveedor' }, { name: 'numero', label: 'Número de factura' }, { name: 'cheque', label: 'Número de cheque' }, { name: 'monto', label: 'Monto exacto (CLP)' },
  ],
  'cierre-caja': [branch, { ...regularStatus, options: Object.entries(cashStateLabel).map(([id, label]) => ({ id, label })) }, from, to],
  merma: [branch, regularStatus, from, to, { name: 'tipo', label: 'Tipo de merma' }, { name: 'producto', label: 'Producto' }],
  traspasos: [
    { ...branch, label: 'Sucursal participante' },
    { ...branch, name: 'origen', label: 'Origen' }, { ...branch, name: 'destino', label: 'Destino' },
    { ...regularStatus, options: [
      { id: 'pendiente', label: 'Pendiente' }, { id: 'confirmado', label: 'Confirmado' },
      { id: 'observado', label: 'Observado' }, { id: 'cancelado', label: 'Cancelado' },
    ] },
    { ...from, label: 'Imputación desde' }, { ...to, label: 'Imputación hasta' },
  ],
};

/** Filtros que se aplican apenas se eligen, sin esperar "Aplicar filtros":
 *  son un interruptor de vista, y esperar el botón se lee como que no andan. */
const instantFilters: readonly FilterName[] = ['consolidacion'];

export default function AdminFilters({ view, values, onChange, onApply, onClear }: {
  view: AdminView;
  values: AdminFilterValues;
  onChange: (values: AdminFilterValues) => void;
  /** Con `next`, aplica esos valores en vez del borrador guardado. */
  onApply: (next?: AdminFilterValues) => void;
  onClear: () => void;
}) {
  return (
    <form aria-label="Filtros" className={`${panelClass} space-y-4 p-4 sm:p-5`} onSubmit={(event) => { event.preventDefault(); onApply(); }}>
      <h2 className="flex items-center gap-2 text-sm font-bold">
        <Filter aria-hidden="true" className="size-4 text-[var(--brand-navy)]" /> Filtros
      </h2>
      <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-4">
        {fields[view].map(({ name, label, options, allLabel, type }) => {
          const value = values[name] ?? (name === 'campoFecha' ? 'vencimiento' : '');
          if (name === 'proveedor') {
            return <CatalogoSelect key={name} catalogo="proveedor" name={name} label={label} value={value}
              soloSugerencias onValueChange={(proveedor) => onChange({ ...values, proveedor })} />;
          }
          return (
            <label key={name} className="min-w-0 space-y-1">
              <span className="block text-[13px] font-semibold">{label}</span>
              {options ? (
                <select name={name} className={controlClass} value={value} onChange={(event) => {
                  const next = { ...values, [name]: event.target.value };
                  onChange(next);
                  if (instantFilters.includes(name)) onApply(next);
                }}>
                  {allLabel && <option value="">{allLabel}</option>}
                  {options.map(({ id, label: optionLabel }) => <option key={id} value={id}>{optionLabel}</option>)}
                </select>
              ) : (
                <input name={name} className={controlClass} type={type ?? 'text'} value={value}
                  min={name === 'hasta' ? values.desde : undefined} max={name === 'desde' ? values.hasta : undefined}
                  inputMode={name === 'monto' ? 'numeric' : undefined}
                  onChange={(event) => onChange({ ...values, [name]: name === 'monto' ? event.target.value.replace(/\D/g, '') : event.target.value })} />
              )}
            </label>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-2 border-t border-[var(--border)] pt-3">
        <button type="submit" className={primaryButton}>Aplicar filtros</button>
        <button type="button" onClick={onClear} className={secondaryButton}>Limpiar filtros</button>
      </div>
    </form>
  );
}
