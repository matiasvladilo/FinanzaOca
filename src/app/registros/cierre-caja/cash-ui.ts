import {
  CASH_FIRST_DATE, CASH_RESPONSIBLE_MAX, type CashAction, type CashFields, type CashRecord,
} from '@/lib/gestion-locales/cash-contract';
import { isCalendarDate } from '@/lib/gestion-locales/invoice-input';
import type { FieldErrors } from '../facturas/InvoiceFields';
import type { InvoiceScope } from '../facturas/invoice-ui';

export const cashCurrency = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' });
export const cashTimestamp = new Intl.DateTimeFormat('es-CL', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago',
});
export const cashPayments = [
  { name: 'efectivo', label: 'Efectivo final' },
  { name: 'tarjetas', label: 'Tarjetas' },
  { name: 'transferencias', label: 'Transferencias' },
] as const;
export type PaymentValues = Record<(typeof cashPayments)[number]['name'], string>;
export type CashFailure = { message: string; code?: string; errors?: FieldErrors };

export const cashStateLabel = { registrada: 'Registrado', anulada: 'Anulado' };
export const cashRequestLabel = { correccion: 'corrección', anulacion: 'anulación' };
export const cashActions: Record<CashAction, { label: string; submit: string; success: string }> = {
  solicitar_correccion: { label: 'Solicitar corrección', submit: 'Enviar solicitud', success: 'Solicitud enviada.' },
  solicitar_anulacion: { label: 'Solicitar anulación', submit: 'Enviar solicitud', success: 'Solicitud enviada.' },
  corregir: { label: 'Corregir cierre', submit: 'Guardar corrección', success: 'Corrección guardada.' },
  anular: { label: 'Anular cierre', submit: 'Confirmar anulación', success: 'Cierre anulado.' },
  restaurar: { label: 'Restaurar cierre', submit: 'Confirmar restauración', success: 'Cierre restaurado.' },
  rechazar: { label: 'Rechazar solicitud', submit: 'Confirmar rechazo', success: 'Solicitud rechazada.' },
};

export function availableCashActions(cash: CashRecord, scope: InvoiceScope): CashAction[] {
  if (scope.role === 'local') {
    return cash.estado === 'registrada' && !cash.solicitud ? ['solicitar_correccion', 'solicitar_anulacion'] : [];
  }
  if (cash.estado === 'anulada') return ['restaurar'];
  if (cash.solicitud === 'correccion') return ['corregir', 'rechazar'];
  if (cash.solicitud === 'anulacion') return ['anular', 'rechazar'];
  return ['corregir', 'anular'];
}

export function formatCashDate(date: string) {
  const [year, month, day] = date.split('-');
  return `${day}/${month}/${year}`;
}

function cashAmount(value: string): number {
  const amount = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(amount) ? amount : NaN;
}

export function cashTotal(values: PaymentValues) {
  return cashAmount(values.efectivo) + cashAmount(values.tarjetas) + cashAmount(values.transferencias);
}

export function readCashFields(form: FormData, today: string): { fields: CashFields; errors: FieldErrors } {
  const fecha = String(form.get('fecha') ?? '');
  const responsable = String(form.get('responsable') ?? '').trim();
  const efectivo = cashAmount(String(form.get('efectivo') ?? ''));
  const tarjetas = cashAmount(String(form.get('tarjetas') ?? ''));
  const transferencias = cashAmount(String(form.get('transferencias') ?? ''));
  const amounts = { efectivo, tarjetas, transferencias };
  const total = efectivo + tarjetas + transferencias;
  const errors: FieldErrors = {};
  if (!isCalendarDate(fecha)) errors.fecha = 'Ingresa una fecha válida.';
  else if (fecha < CASH_FIRST_DATE || fecha > today) errors.fecha = 'Ingresa una fecha entre el 01/01/2020 y hoy.';
  if (!responsable) errors.responsable = 'Ingresa el nombre de la persona responsable.';
  else if ([...responsable].length > CASH_RESPONSIBLE_MAX) {
    errors.responsable = `El nombre debe tener hasta ${CASH_RESPONSIBLE_MAX} caracteres.`;
  }
  for (const { name } of cashPayments) {
    if (Number.isNaN(amounts[name])) errors[name] = 'Ingresa un monto entero en pesos, mayor o igual a cero.';
  }
  if (!Number.isNaN(total) && !Number.isSafeInteger(total)) {
    errors.transferencias = 'Reduce los montos. La suma de los medios de pago excede el máximo permitido.';
  }
  return { fields: { fecha, responsable, ...amounts }, errors };
}
