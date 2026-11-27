import 'server-only';

import type { ControlPanData } from '@/app/api/produccion-data/handler';
import type { GastoFactura } from '@/lib/data/gastos';
import { mergeAnalysisExpenses, type ExpenseCutovers } from './analysis-merge';
import { loadAnalysisRows, loadMermaAnalysisRows } from './analysis-store';
import { normalizeBranch } from './authorization';

export type ProductionPreview = { session: string | undefined; cutovers: ExpenseCutovers; productionReader?: boolean };

const productionBranch = 'produccion';
const historicalCosts = [
  { fecha: '2026-08-31', proveedor: 'Proveedor histórico ficticio', monto: 50000 },
  { fecha: '2026-09-04', proveedor: 'Proveedor ficticio después del corte', monto: 150000 },
];
const syntheticRevenue = ['2026-08-31', '2026-09-04', '2026-11-26'];

function calendarFields(fecha: string) {
  return { fecha, anio: Number(fecha.slice(0, 4)), mes: Number(fecha.slice(5, 7)), date: new Date(`${fecha}T00:00:00Z`) };
}

export async function loadPreviewProductionCosts({ session, cutovers, productionReader = false }: ProductionPreview, from: string, to: string): Promise<GastoFactura[]> {
  const cutoff = cutovers.produccion;
  const historical = historicalCosts.filter(({ fecha }) => fecha >= from && fecha <= to && (!cutoff || fecha < cutoff));
  const recorded = cutoff && cutoff <= to
    ? await loadAnalysisRows(session, productionBranch, from > cutoff ? from : cutoff, productionReader)
    : { invoices: [], transfers: [] };
  const merged = mergeAnalysisExpenses([], recorded.invoices, recorded.transfers, cutovers, productionBranch, { includeProduction: true });
  return [...historical, ...merged.filter(({ fecha, tipo }) => tipo === 'GASTO' && fecha >= from && fecha <= to)]
    .map(({ fecha, monto, proveedor }) => ({ ...calendarFields(fecha), local: 'Producción', monto, proveedor }));
}

async function loadPreviewProductionWaste({ session, cutovers, productionReader = false }: ProductionPreview, from: string, to: string) {
  const cutoff = cutovers.produccion;
  if (!cutoff || cutoff > to) return [];
  const start = from > cutoff ? from : cutoff;
  const rows = await loadMermaAnalysisRows(session, productionBranch, start, productionReader);
  return rows.filter(({ branch, fecha }) => branch === productionBranch && fecha >= start && fecha <= to)
    .map(({ fecha, tipo, producto, monto }) => ({ ...calendarFields(fecha), local: 'Producción', tipo, producto, monto }));
}

export function previewProductionRevenue(from: string, to: string) {
  const dates = syntheticRevenue.filter((fecha) => fecha >= from && fecha <= to);
  const orders = dates.map((fecha) => ({ created_at: `${fecha}T15:00:00Z`, total: 1200000 }));
  const items = dates.flatMap((fecha) => {
    const created_at = `${fecha}T15:00:00Z`;
    return [
      { created_at, product_id: 'pan-prueba', product_name: 'Pan de prueba', quantity: 10, price: 75000, user_id: 'cuenta-prueba' },
      { created_at, product_id: 'bebida-prueba', product_name: 'Bebida de prueba', quantity: 5, price: 20000, user_id: 'cuenta-prueba' },
    ];
  });
  const ventasData = {
    orders, items,
    productCategoryMap: { 'pan-prueba': 'Panadería', 'bebida-prueba': 'Bebidas' } as Record<string, string>,
    categoriasExcluidas: new Set(['Bebidas']),
    accountNameMap: { 'cuenta-prueba': 'PV ficticio' } as Record<string, string>,
  };
  const deudaPorMes: Record<string, number> = {};
  const deudaPorDia = 80000;
  const deudaGenerada = dates.length * deudaPorDia;
  const kg = dates.length * 40;
  for (const fecha of dates) {
    const month = fecha.slice(0, 7);
    deudaPorMes[month] = (deudaPorMes[month] ?? 0) + deudaPorDia;
  }
  const controlPan: ControlPanData | null = dates.length ? {
    kpi: { totalKg: kg, totalDeudaGenerada: deudaGenerada, totalPagado: 0, saldoPendiente: deudaGenerada },
    salidasPorCliente: [{ local: 'Cliente externo ficticio', kg, deudaGenerada }],
    cuentaCorriente: [],
    deudaPorMes,
  } : null;

  const panExternoPorDia = Object.fromEntries(dates.map(fecha => [fecha, deudaPorDia]));
  return { ventasData, controlPan, panExternoPorDia };
}

export async function loadPreviewProductionDashboard(preview: ProductionPreview, from: string, to: string, local = 'todos') {
  const { ventasData, controlPan } = previewProductionRevenue(from, to);
  const showCostsAndWaste = local.toLowerCase() === 'todos' || normalizeBranch(local) === productionBranch;
  const [gastos, mermaData] = showCostsAndWaste
    ? await Promise.all([loadPreviewProductionCosts(preview, from, to), loadPreviewProductionWaste(preview, from, to)])
    : [[], []];
  return [gastos, mermaData, ventasData, controlPan] as const;
}
