import { parseExpenseCutovers } from './analysis-merge';

/**
 * El marcador de aislamiento solo vale en desarrollo. Si `GESTION_LOCALES_ENV`
 * se filtrara al entorno de un despliegue, la vista de pruebas quedaría activa
 * en producción y los informes programados dejarían de entregarse en silencio.
 * El lanzador aislado fuerza `NODE_ENV=development`, así que la comprobación no
 * cambia el flujo local.
 */
export function isIsolatedWorkspace() {
  return process.env.NODE_ENV === 'development'
    && process.env.GESTION_LOCALES_ENV === 'local-isolated';
}

export function isIsolatedAnalysisPreview() {
  return isIsolatedWorkspace()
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
