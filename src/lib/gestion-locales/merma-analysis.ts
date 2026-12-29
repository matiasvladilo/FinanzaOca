import 'server-only';

import type { MermaReportData } from '@/app/api/merma-data/handler';
import { agruparMontosPorTexto, esMermaCorporativa, esRetiroCorporativoConocido, normalizeRetiroCorporativo } from '@/lib/data/parsers';
import { buildDateRange, filterByDateRange } from '@/lib/date-utils';
import { cutoverFor, financialBranchName, parseExpenseCutovers } from './analysis-merge';
import { loadMermaAnalysisRows } from './analysis-store';
import type { RecordsBranch } from './invoice-contract';

const previewSheets = [
  ['la-reina', '2026-08-31', 6000],
  ['bilbao', '2026-08-31', 4000],
  ['la-reina', '2026-09-04', 8000],
  ['bilbao', '2026-09-08', 5000],
] as const;

export function normalizeMermaDescription(producto: string, tipo: string) {
  if (esRetiroCorporativoConocido(producto)) return { producto: normalizeRetiroCorporativo(producto), tipo: 'Corporativo' };
  return { producto: esMermaCorporativa(tipo) ? normalizeRetiroCorporativo(producto) : producto, tipo };
}

type Origin = 'sheets' | 'supabase';
function toRow(
  id: string, branch: RecordsBranch, fechaISO: string, producto: string, tipo: string, monto: number, origenDatos: Origin,
) {
  const [year, month, day] = fechaISO.split('-');
  const anio = Number(year);
  const mes = Number(month);
  return {
    id, local: branch === 'produccion' ? 'Producción' : financialBranchName(branch)!,
    ...normalizeMermaDescription(producto, tipo), monto, fecha: `${day}/${month}/${year}`,
    date: new Date(anio, mes - 1, Number(day)), mes, anio, origenDatos,
  };
}

export async function loadPreviewMermaRows(session: string | undefined, scope: RecordsBranch | null) {
  const cutovers = parseExpenseCutovers(process.env.GESTION_LOCALES_CORTE_GASTOS);
  if (!cutovers) throw new Error('Faltan las fechas de corte.');
  const minDate = scope ? cutoverFor(scope, cutovers) : Object.values(cutovers).sort()[0];
  const recorded = minDate ? await loadMermaAnalysisRows(session, scope, minDate) : [];
  const rows: ReturnType<typeof toRow>[] = [];
  for (const [index, [branch, fecha, monto]] of previewSheets.entries()) {
    if (scope && branch !== scope) continue;
    const cutover = cutoverFor(branch, cutovers);
    if (cutover && fecha >= cutover) continue;
    rows.push(toRow(`historico-${index + 1}`, branch, fecha, 'Producto histórico ficticio', 'Vencimiento', monto, 'sheets'));
  }
  for (const item of recorded) {
    if (scope ? item.branch !== scope : item.branch === 'produccion') continue;
    const cutover = cutoverFor(item.branch, cutovers);
    if (cutover && item.fecha >= cutover) {
      rows.push(toRow(item.id, item.branch, item.fecha, item.producto, item.tipo, item.monto, 'supabase'));
    }
  }
  return rows;
}

export async function fetchPreviewMermaForReport(
  session: string | undefined, scope: RecordsBranch | null, fechaDesde: string, fechaHasta: string,
): Promise<MermaReportData> {
  const { desde, hasta } = buildDateRange(fechaDesde, fechaHasta);
  const rows = (await loadPreviewMermaRows(session, scope)).filter(r => filterByDateRange(r.date, desde, hasta));
  const totalMerma = rows.reduce((total, row) => total + row.monto, 0);
  if (!Number.isSafeInteger(totalMerma)) throw new Error('El total de Merma supera el rango de cálculo.');
  const percent = (monto: number) => totalMerma > 0 ? Math.round((monto / totalMerma) * 100) : 0;
  const porTipo = agruparMontosPorTexto(rows.map(r => ({ texto: r.tipo, monto: r.monto })))
    .map(({ nombre, monto }) => ({ tipo: nombre, monto, pct: percent(monto) }));
  const locals = new Map<string, number>();
  for (const row of rows) locals.set(row.local, (locals.get(row.local) ?? 0) + row.monto);
  const porLocal = [...locals.entries()].sort(([, a], [, b]) => b - a)
    .map(([local, monto]) => ({ local, monto, pct: percent(monto) }));
  return { totalMerma, porLocal, porTipo };
}
