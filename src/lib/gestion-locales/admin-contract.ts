import type { CashRecord } from './cash-contract';
import type { InvoiceRecord } from './invoice-contract';
import type { MermaRecord } from './merma-contract';
import type { TransferRecord } from './transfer-contract';

export const ADMIN_API_PATH = '/api/gestion-locales/administracion';
export const ADMIN_MODULES = ['facturas', 'cierre-caja', 'merma', 'traspasos'] as const;
export const ADMIN_PAGE_SIZE = 25;
export type AdminModule = typeof ADMIN_MODULES[number];
export type AdminView = AdminModule | 'por-revisar';

/** Marca de consolidación bancaria; solo la lee el panel de administración. */
export type AdminInvoice = InvoiceRecord & { consolidadaEn?: string | null; consolidadaPor?: string | null };

export type AdminRow = (
  | { modulo: 'facturas'; registro: AdminInvoice }
  | { modulo: 'cierre-caja'; registro: CashRecord }
  | { modulo: 'merma'; registro: MermaRecord }
  | { modulo: 'traspasos'; registro: TransferRecord }
) & { solicitadoEn?: string; motivo?: string | null; solicitadoPor?: string | null };

export const ADMIN_CONSOLIDATE_PATH = ADMIN_API_PATH + '/consolidar';

export type AdminResult = { registros: AdminRow[]; hayMas: boolean; siguiente?: string };
