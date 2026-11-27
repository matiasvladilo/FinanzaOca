import { parseExpenseCutovers } from './analysis-merge';

export function isIsolatedWorkspace() {
  return process.env.GESTION_LOCALES_ENV === 'local-isolated';
}

export function isIsolatedAnalysisPreview() {
  return process.env.NODE_ENV === 'development'
    && isIsolatedWorkspace()
    && process.env.GESTION_LOCALES_STAGING_RELAY === '1';
}

export function usesAnalysisFixtures() {
  if (!isIsolatedAnalysisPreview() || process.env.GESTION_LOCALES_ANALISIS_FICTICIO !== '1') return false;
  try {
    return parseExpenseCutovers(process.env.GESTION_LOCALES_CORTE_GASTOS) !== null;
  } catch {
    return false;
  }
}

const SHEET_HEADERS = ['Fecha emitida', 'Tipo (Ingreso/Gasto)', 'Subtipo Doc', 'Proveedor', 'Medio de Pago', 'Total Factura'];
const expenseFixtures = [
  { sucursal: 'La Reina', historico: '250000', duplicado: '1000000' },
  { sucursal: 'Bilbao', historico: '120000', duplicado: '300000' },
];

export function previewExpenseSheets() {
  return expenseFixtures.map(({ sucursal, historico, duplicado }) => ({
    sucursal,
    rows: [
      SHEET_HEADERS,
      ['31/08/2026', 'GASTO', 'Factura', 'Proveedor histórico ficticio', 'Cheque', historico],
      ['04/09/2026', 'GASTO', 'Factura', 'Proveedor de planilla después del corte', 'Cheque', duplicado],
    ],
  }));
}
