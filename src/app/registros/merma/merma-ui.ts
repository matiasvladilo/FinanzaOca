import {
  MERMA_FIRST_DATE, MERMA_PRODUCT_MAX, MERMA_TYPE_MAX, type MermaAction, type MermaFields, type MermaRecord,
} from '@/lib/gestion-locales/merma-contract';
import { isCalendarDate } from '@/lib/gestion-locales/invoice-input';
import type { FieldErrors } from '../facturas/InvoiceFields';
import type { InvoiceScope } from '../facturas/invoice-ui';

export type MermaQuery = { branch: string; month: string; page: number };
export type MermaFailure = { message: string; code?: string; errors?: FieldErrors };

export const mermaCurrency = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' });
export const mermaTimestamp = new Intl.DateTimeFormat('es-CL', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago',
});
export const statusLabel = { registrada: 'Registrada', anulada: 'Anulada' };
export const requestLabel = { correccion: 'corrección', anulacion: 'anulación' };

export const actions: Record<MermaAction, { label: string; submit: string; success: string }> = {
  solicitar_correccion: { label: 'Solicitar corrección', submit: 'Enviar solicitud', success: 'Solicitud enviada.' },
  solicitar_anulacion: { label: 'Solicitar anulación', submit: 'Enviar solicitud', success: 'Solicitud enviada.' },
  corregir: { label: 'Corregir merma', submit: 'Guardar corrección', success: 'Corrección guardada.' },
  anular: { label: 'Anular merma', submit: 'Confirmar anulación', success: 'Merma anulada.' },
  restaurar: { label: 'Restaurar merma', submit: 'Confirmar restauración', success: 'Merma restaurada.' },
  rechazar: { label: 'Rechazar solicitud', submit: 'Confirmar rechazo', success: 'Solicitud rechazada.' },
};

export function availableActions(merma: MermaRecord, scope: InvoiceScope): MermaAction[] {
  if (scope.role === 'local') {
    return merma.estado === 'registrada' && !merma.solicitud
      ? ['solicitar_correccion', 'solicitar_anulacion']
      : [];
  }
  if (merma.estado === 'anulada') return ['restaurar'];
  if (merma.solicitud === 'correccion') return ['corregir', 'rechazar'];
  if (merma.solicitud === 'anulacion') return ['anular', 'rechazar'];
  return ['corregir', 'anular'];
}

export function readMermaFields(form: FormData, today: string): { fields: MermaFields; errors: FieldErrors } {
  const producto = String(form.get('producto') ?? '').trim();
  const tipo = String(form.get('tipo') ?? '').trim();
  const fecha = String(form.get('fecha') ?? '');
  const rawAmount = String(form.get('monto') ?? '');
  const monto = Number(rawAmount);
  const errors: FieldErrors = {};
  if (!producto || [...producto].length > MERMA_PRODUCT_MAX) {
    errors.producto = `Ingresa un producto o una descripción de hasta ${MERMA_PRODUCT_MAX} caracteres.`;
  }
  if (!tipo || [...tipo].length > MERMA_TYPE_MAX) {
    errors.tipo = `Ingresa un tipo de hasta ${MERMA_TYPE_MAX} caracteres.`;
  }
  if (!isCalendarDate(fecha) || fecha < MERMA_FIRST_DATE || fecha > today) {
    errors.fecha = 'Ingresa una fecha desde 2020 hasta hoy.';
  }
  if (!/^\d+$/.test(rawAmount) || !Number.isSafeInteger(monto) || monto < 1) {
    errors.monto = 'Ingresa un monto entero mayor que cero.';
  }
  return { fields: { producto, tipo, fecha, monto }, errors };
}
