import type { RegistroFactura } from '@/app/api/ventas/handler';
import type { AnalysisInvoice, AnalysisTransfer } from './analysis-store';
import { normalizeBranch } from './authorization';
import type { RecordsBranch } from './invoice-contract';
import { isCalendarDate } from './invoice-input';

const expenseBranchNames = {
  'la-reina': 'La Reina', pv: 'PV', pt: 'PT', bilbao: 'Bilbao',
} as const;
type ExpenseBranch = keyof typeof expenseBranchNames;
export type ExpenseCutovers = Partial<Record<RecordsBranch, string>>;

function isExpenseBranch(branch: string | undefined): branch is ExpenseBranch {
  return branch !== undefined && Object.hasOwn(expenseBranchNames, branch);
}

function isCutoverBranch(branch: string | undefined): branch is RecordsBranch {
  return branch === 'produccion' || isExpenseBranch(branch);
}

export function parseExpenseCutovers(raw: string | undefined): ExpenseCutovers | null {
  if (raw === undefined) return null;
  const config: unknown = JSON.parse(raw);
  if (!config || typeof config !== 'object' || Array.isArray(config) || !Object.keys(config).length
    || Object.entries(config).some(([key, date]) => !isCutoverBranch(key) || !isCalendarDate(date) || date < '2020-01-01')) {
    throw new Error('Fecha de corte de gastos inválida.');
  }
  return config as ExpenseCutovers;
}

export function cutoverFor(branch: string | undefined, cutovers: ExpenseCutovers) {
  return isCutoverBranch(branch) ? cutovers[branch] : undefined;
}

export function financialBranchName(branch: RecordsBranch) {
  return isExpenseBranch(branch) ? expenseBranchNames[branch] : undefined;
}
function dateFields(fecha: string) {
  return { fecha, mes: Number(fecha.slice(5, 7)), anio: Number(fecha.slice(0, 4)) };
}

export function mergeAnalysisExpenses(
  historical: readonly RegistroFactura[],
  invoices: readonly AnalysisInvoice[],
  transfers: readonly AnalysisTransfer[],
  cutovers: ExpenseCutovers,
  localBranch: RecordsBranch | null,
  { includeProduction = false } = {},
): RegistroFactura[] {
  const displayName = (branch: RecordsBranch) => branch === 'produccion' && includeProduction
    ? 'Producción' : financialBranchName(branch);
  const rows: RegistroFactura[] = [];
  for (const invoice of historical) {
    const branch = normalizeBranch(invoice.sucursal);
    const cutoff = cutoverFor(branch, cutovers);
    if ((localBranch === null || localBranch === branch) && (!cutoff || invoice.fecha < cutoff)) {
      rows.push({ ...invoice, origenDatos: 'sheets' });
    }
  }

  const invoiceIds = new Set<string>();
  for (const invoice of invoices) {
    const branch = invoice.branch;
    const sucursal = displayName(branch);
    if (!sucursal || (localBranch !== null && branch !== localBranch) || invoiceIds.has(invoice.id)) continue;
    const cutoff = cutovers[branch];
    if (!cutoff || invoice.fecha_emision < cutoff) continue;
    invoiceIds.add(invoice.id);
    rows.push({
      id: invoice.id,
      sucursal,
      ...dateFields(invoice.fecha_emision),
      tipo: invoice.tipo, subtipo: invoice.subtipo, proveedor: invoice.proveedor,
      medioPago: invoice.medio_pago ?? '', monto: invoice.total_factura, origenDatos: 'supabase',
    });
  }

  const transferIds = new Set<string>();
  for (const transfer of transfers) {
    const { origen, destino, fecha_imputacion } = transfer;
    if (transferIds.has(transfer.id)) continue;
    const originCutoff = cutovers[origen];
    const destinationCutoff = cutovers[destino];
    if (!originCutoff || !destinationCutoff || fecha_imputacion < originCutoff || fecha_imputacion < destinationCutoff) continue;
    transferIds.add(transfer.id);
    for (const [branch, sign] of [[origen, -1], [destino, 1]] as const) {
      const sucursal = displayName(branch);
      if (!sucursal || (localBranch !== null && branch !== localBranch)) continue;
      rows.push({
        id: transfer.id + ':' + branch,
        sucursal, ...dateFields(fecha_imputacion),
        tipo: 'GASTO', subtipo: 'Traspaso financiero', proveedor: '', medioPago: '',
        monto: sign * transfer.monto, origenDatos: 'traspaso',
      });
    }
  }
  return rows.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.sucursal.localeCompare(b.sucursal));
}
