/**
 * GET /api/informes/generate
 * Genera un informe de gestión para un período y sucursal dados.
 *
 * Query params:
 *   fechaDesde  YYYY-MM-DD
 *   fechaHasta  YYYY-MM-DD
 *   sucursal    nombre del local (o vacío para todos)
 *   tipo        "daily" | "weekly" | "monthly" (informativo, no filtra)
 */

import { NextRequest, NextResponse } from 'next/server';
import { toLocalDate, filterByDateRange, toLocalISODate, ultimoDiaDelMes, hoyISOChile } from '@/lib/date-utils';
import { normalizeProveedorName } from '@/lib/data/parsers';
import { getDistribuidoraConfig } from '@/lib/google-sheets';
import { fetchGastosFacturas, topProveedores } from '@/lib/data/gastos';
import { requireAuth } from '@/lib/auth-api';
import { getPermissions, type Role } from '@/lib/auth';
import { SESSION_COOKIE } from '@/lib/session-cookies';
import { GET as getCierreCaja, fetchCierreCajaData } from '@/app/api/cierre-caja/handler';
import { GET as getVentas, fetchVentasData } from '@/app/api/ventas/handler';
import { fetchMermaForReport, MermaReportData } from '@/app/api/merma-data/handler';
import { fetchProduccionForReport, ProduccionReportDataFull } from '@/app/api/produccion-data/handler';
import { fetchGastoFijoForReport, GastoFijoData, fetchGastoIndirectoForReport, GastoIndirectoData } from '@/lib/gasto-fijo';
import { financialBranchName, parseExpenseCutovers } from '@/lib/gestion-locales/analysis-merge';
import { isIsolatedWorkspace, usesAnalysisFixtures } from '@/lib/gestion-locales/analysis-preview';
import { getRecordsActor, resolveRecordsBranch } from '@/lib/gestion-locales/authorization';
import type { RecordsBranch } from '@/lib/gestion-locales/invoice-contract';
import { isCalendarDate } from '@/lib/gestion-locales/invoice-input';
import { fetchPreviewMermaForReport } from '@/lib/gestion-locales/merma-analysis';
import type { ProductionPreview } from '@/lib/gestion-locales/production-preview';
import { recordsReply } from '@/lib/gestion-locales/records-api';

// Forzar runtime Node (no Edge) y más tiempo: agrega datos de varias
// planillas de Sheets, puede tardar más que el default de una Edge Function.
// ── Tipos internos ────────────────────────────────────────────────────────────

interface RegistroDiario {
  fecha: string;
  local: string;
  ventas: number;
}

interface RegistroGasto {
  fecha: string;
  sucursal: string;
  monto: number;
  proveedor: string;
  origenDatos?: string;
}

interface CierreCajaResponse {
  ok: boolean;
  registrosDiarios?: RegistroDiario[];
}

interface VentasResponse {
  ok: boolean;
  registrosDiariosGastos?: RegistroGasto[];
  topProveedores?: Array<{ nombre: string; monto: number }>;
}

interface SucursalMetrics {
  ventas: number;
  gastos: number;
  margen: number;
  transacciones: number;
  /**
   * Sólo presente cuando fechaHasta corta antes de fin de mes (ver
   * cortaAntesDeFinDeMes más abajo). Es el gasto de ese local en el mes
   * calendario completo, no acotado al corte pedido — para poder comparar
   * "lo que va" contra "cómo termina siendo el mes".
   */
  gastosMesCompleto?: number;
}

interface PeriodMetrics {
  ventas: number;
  gastos: number;
  margen: number;
  margenPct: number;
  transacciones: number;
  ticketPromedio: number;
  porSucursal: Record<string, SucursalMetrics>;
  topProveedores: Array<{ nombre: string; monto: number; pct: number }>;
  porDia: Array<{ fecha: string; ventas: number; gastos: number }>;
}

interface Insight {
  id: string;
  type: 'positive' | 'negative' | 'warning';
  severity: 'high' | 'medium' | 'low';
  titulo: string;
  descripcion: string;
  valor?: number;
  delta?: number;
  accion?: string;
}

// ── Helpers de fecha para el período anterior ─────────────────────────────────

function offsetDate(isoDate: string, days: number): string {
  const d = toLocalDate(isoDate);
  if (!d) return isoDate;
  const result = new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 0, 0, 0, 0);
  return toLocalISODate(result);
}

function daysBetween(isoFrom: string, isoTo: string): number {
  const from = toLocalDate(isoFrom);
  const to = toLocalDate(isoTo);
  if (!from || !to) return 0;
  return Math.round((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24));
}

// ── Distribuidora (bloque informativo) ───────────────────────────────────────

export interface DistribuidoraReportData {
  /** Lo que Distribuidora le compró a terceros en el período. */
  gastoExterno: number;
  facturas: number;
  topProveedores: Array<{ nombre: string; monto: number }>;
  /** Lo que los locales anotaron como compra a Distribuidora en el período. */
  traspasoALocales: number;
  porLocal: Array<{ local: string; monto: number }>;
}

/**
 * Gasto de la Distribuidora en el período, leído de su propia planilla.
 *
 * Va al informe como bloque informativo: NO se suma a los totales del período.
 * Distribuidora traspasa al costo, así que lo que le compra un local ya está
 * anotado como gasto de ese local — el dato acá sirve para ver cuánto compró
 * afuera y cuánto de eso ya salió hacia los locales.
 */
export async function fetchDistribuidoraForReport(
  fechaDesde: string,
  fechaHasta: string,
): Promise<Omit<DistribuidoraReportData, 'traspasoALocales' | 'porLocal'> | null> {
  const config = getDistribuidoraConfig();
  if (!config) return null;

  const desde = toLocalDate(fechaDesde);
  const hasta = toLocalDate(fechaHasta);
  if (!desde || !hasta) return null;
  hasta.setHours(23, 59, 59, 999);

  // fetchGastosFacturas ya no corta por hoy (ver gastos.ts) — este reporte
  // no tiene toggle, así que preserva el comportamiento de siempre acá.
  const HOY_ISO = hoyISOChile();
  const gastos = (await fetchGastosFacturas(config.id, 'todos', desde, hasta))
    .filter(r => r.fecha <= HOY_ISO);
  return {
    gastoExterno: gastos.reduce((s, r) => s + r.monto, 0),
    facturas: gastos.length,
    topProveedores: topProveedores(gastos, 5),
  };
}

/** Suma el gasto de cada local dentro de [desde, hasta] — misma lógica que
 *  calcMetrics pero acotada a lo que hace falta para el "mes completo",
 *  sin recalcular ventas ni el resto de las métricas. */
function sumGastosPorSucursal(
  gastos: RegistroGasto[],
  desde: Date | null,
  hasta: Date | null,
  sucursal: string,
): Record<string, number> {
  const porSucursal: Record<string, number> = {};
  for (const r of gastos) {
    const d = toLocalDate(r.fecha);
    if (!filterByDateRange(d, desde, hasta)) continue;
    if (sucursal && r.sucursal !== sucursal) continue;
    porSucursal[r.sucursal] = (porSucursal[r.sucursal] ?? 0) + r.monto;
  }
  return porSucursal;
}

// ── Cálculo de métricas por período ──────────────────────────────────────────

function calcMetrics(
  registros: RegistroDiario[],
  gastos: RegistroGasto[],
  desde: Date | null,
  hasta: Date | null,
  sucursal: string,
  allProveedores: Array<{ nombre: string; monto: number }>,
): PeriodMetrics {
  // Filtrar ventas (cierre-caja)
  const ventasFiltradas = registros.filter(r => {
    const d = toLocalDate(r.fecha);
    if (!filterByDateRange(d, desde, hasta)) return false;
    if (sucursal && r.local !== sucursal) return false;
    return true;
  });

  // Filtrar gastos (ventas/facturas)
  const gastosFiltrados = gastos.filter(r => {
    const d = toLocalDate(r.fecha);
    if (!filterByDateRange(d, desde, hasta)) return false;
    if (sucursal && r.sucursal !== sucursal) return false;
    return true;
  });

  const totalVentas = ventasFiltradas.reduce((s, r) => s + r.ventas, 0);
  const totalGastos = gastosFiltrados.reduce((s, r) => s + r.monto, 0);
  const margen = totalVentas - totalGastos;
  const margenPct = totalVentas > 0 ? (margen / totalVentas) * 100 : 0;

  // Transacciones = número de registros de cierre de caja en el período
  const transacciones = ventasFiltradas.length;
  const ticketPromedio = transacciones > 0 ? totalVentas / transacciones : 0;

  // Por sucursal
  const porSucursal: Record<string, SucursalMetrics> = {};
  for (const r of ventasFiltradas) {
    if (!porSucursal[r.local]) porSucursal[r.local] = { ventas: 0, gastos: 0, margen: 0, transacciones: 0 };
    porSucursal[r.local].ventas += r.ventas;
    porSucursal[r.local].transacciones++;
  }
  for (const r of gastosFiltrados) {
    if (!porSucursal[r.sucursal]) porSucursal[r.sucursal] = { ventas: 0, gastos: 0, margen: 0, transacciones: 0 };
    porSucursal[r.sucursal].gastos += r.monto;
  }
  for (const nombre of Object.keys(porSucursal)) {
    porSucursal[nombre].margen = porSucursal[nombre].ventas - porSucursal[nombre].gastos;
  }

  // Top proveedores en el período (re-calcular desde registros filtrados).
  // Unificar variantes tipeadas a mano antes de agrupar — ver normalizeProveedorName.
  const proveedorMap: Record<string, number> = Object.create(null);
  const proveedorNombres: Record<string, string> = Object.create(null);
  for (const r of gastosFiltrados) {
    if (r.origenDatos === 'traspaso') continue;
    const canonico = normalizeProveedorName(r.proveedor);
    const key = canonico.toLowerCase();
    proveedorMap[key] = (proveedorMap[key] ?? 0) + r.monto;
    if (!proveedorNombres[key]) proveedorNombres[key] = canonico;
  }
  // Si no hay datos en el período, usar top global como referencia
  const topProveedoresSrc = Object.keys(proveedorMap).length > 0
    ? Object.entries(proveedorMap)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 5)
        .map(([key, monto]) => ({ nombre: proveedorNombres[key] ?? key, monto }))
    : allProveedores.slice(0, 5);

  const totalGastosTop = topProveedoresSrc.reduce((s, p) => s + p.monto, 0);
  const topProveedores = topProveedoresSrc.map(p => ({
    nombre: p.nombre,
    monto: p.monto,
    pct: totalGastosTop > 0 ? (p.monto / totalGastosTop) * 100 : 0,
  }));

  // Por día (unificado ventas + gastos)
  const porDiaMap: Record<string, { ventas: number; gastos: number }> = {};
  for (const r of ventasFiltradas) {
    if (!porDiaMap[r.fecha]) porDiaMap[r.fecha] = { ventas: 0, gastos: 0 };
    porDiaMap[r.fecha].ventas += r.ventas;
  }
  for (const r of gastosFiltrados) {
    if (!porDiaMap[r.fecha]) porDiaMap[r.fecha] = { ventas: 0, gastos: 0 };
    porDiaMap[r.fecha].gastos += r.monto;
  }
  const porDia = Object.entries(porDiaMap)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([fecha, v]) => ({ fecha, ventas: v.ventas, gastos: v.gastos }));

  return {
    ventas: totalVentas,
    gastos: totalGastos,
    margen,
    margenPct,
    transacciones,
    ticketPromedio,
    porSucursal,
    topProveedores,
    porDia,
  };
}

function addProductionToMetrics(metrics: PeriodMetrics, production: ProduccionReportDataFull, preview: boolean) {
  if (preview) {
    if (production.totalVentas === 0 && production.gastos === 0 && production.totalPedidos === 0 && !production.porDia?.length) return;
  } else if (production.totalVentas <= 0 && production.gastos <= 0) {
    return;
  }

  metrics.porSucursal['Producción'] = {
    ventas: production.totalVentas,
    gastos: production.gastos,
    margen: production.totalVentas - production.gastos,
    transacciones: production.totalPedidos,
  };
  metrics.ventas += production.totalVentas;
  // La VENTA de Producción suma — es la externa, plata que entró de afuera.
  // Su GASTO no: lo que produce ya lo pagó el local al comprárselo (proveedor
  // "Panadería y Pastelería" en sus Facturas), así que sumarlo contaría el
  // mismo costo dos veces. Queda en porSucursal como referencia, igual que en
  // el dashboard. La excepción es el informe de preview acotado a Producción:
  // ahí no hay facturas de locales con las que duplicar, y sin su gasto el
  // informe mostraría ventas sin costo.
  if (preview) metrics.gastos += production.gastos;
  metrics.margen = metrics.ventas - metrics.gastos;
  metrics.margenPct = metrics.ventas > 0 ? (metrics.margen / metrics.ventas) * 100 : 0;

  if (preview) {
    metrics.transacciones += production.totalPedidos;
    metrics.ticketPromedio = metrics.transacciones > 0 ? metrics.ventas / metrics.transacciones : 0;
    const dias = new Map(metrics.porDia.map(dia => [dia.fecha, dia]));
    for (const { fecha, ventas, gastos } of production.porDia ?? []) {
      const dia = dias.get(fecha);
      dias.set(fecha, { fecha, ventas: (dia?.ventas ?? 0) + ventas, gastos: (dia?.gastos ?? 0) + gastos });
    }
    metrics.porDia = [...dias.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
  }
}

// ── Generación de insights ────────────────────────────────────────────────────

function pctDelta(current: number, previous: number): number {
  if (previous === 0) return current > 0 ? 100 : 0;
  return ((current - previous) / Math.abs(previous)) * 100;
}

function generateInsights(
  current: PeriodMetrics,
  previous: PeriodMetrics,
  deltaVentas: number,
  deltaGastos: number,
  deltaMargen: number,
  deltaTx: number,
): Insight[] {
  const insights: Insight[] = [];
  let idSeq = 0;
  const nextId = (prefix: string) => `${prefix}-${++idSeq}`;

  // Ventas globales
  if (deltaVentas < -10) {
    insights.push({
      id: nextId('ventas'),
      type: 'negative',
      severity: deltaVentas < -25 ? 'high' : 'medium',
      titulo: 'Caída de ventas',
      descripcion: `Las ventas cayeron un ${Math.abs(deltaVentas).toFixed(1)}% respecto al período anterior.`,
      valor: current.ventas,
      delta: deltaVentas,
      accion: 'Revisar causas operativas o estacionales y reforzar acciones comerciales.',
    });
  } else if (deltaVentas > 10) {
    insights.push({
      id: nextId('ventas'),
      type: 'positive',
      severity: 'low',
      titulo: 'Crecimiento de ventas',
      descripcion: `Las ventas crecieron un ${deltaVentas.toFixed(1)}% respecto al período anterior.`,
      valor: current.ventas,
      delta: deltaVentas,
    });
  }

  // Margen
  if (current.margenPct < 0) {
    insights.push({
      id: nextId('margen'),
      type: 'negative',
      severity: 'high',
      titulo: 'Margen negativo',
      descripcion: `El margen es negativo (${current.margenPct.toFixed(1)}%). Los gastos superan las ventas del período.`,
      valor: current.margen,
      delta: deltaMargen,
      accion: 'Auditar gastos del período e identificar egresos extraordinarios.',
    });
  } else if (current.margenPct < 15) {
    insights.push({
      id: nextId('margen'),
      type: 'warning',
      severity: 'medium',
      titulo: 'Margen bajo',
      descripcion: `El margen es del ${current.margenPct.toFixed(1)}%, por debajo del umbral saludable del 15%.`,
      valor: current.margen,
      delta: deltaMargen,
      accion: 'Evaluar estructura de costos y posibilidades de optimización.',
    });
  }

  // Alta dependencia de una sucursal
  const totalVentas = current.ventas;
  if (totalVentas > 0) {
    for (const [nombre, data] of Object.entries(current.porSucursal)) {
      const pct = (data.ventas / totalVentas) * 100;
      if (pct > 60) {
        insights.push({
          id: nextId('dependencia'),
          type: 'warning',
          severity: 'medium',
          titulo: 'Alta dependencia de sucursal',
          descripcion: `"${nombre}" concentra el ${pct.toFixed(1)}% de las ventas totales del período.`,
          valor: pct,
          accion: 'Diversificar esfuerzos comerciales en otras sucursales para reducir riesgo.',
        });
      }
    }
  }

  // Caída por sucursal individual
  for (const [nombre, dataCurrent] of Object.entries(current.porSucursal)) {
    const dataPrev = previous.porSucursal[nombre];
    if (!dataPrev || dataPrev.ventas === 0) continue;
    const delta = pctDelta(dataCurrent.ventas, dataPrev.ventas);
    if (delta < -15) {
      insights.push({
        id: nextId(`suc-${nombre}`),
        type: 'negative',
        severity: delta < -30 ? 'high' : 'medium',
        titulo: `Caída de ventas en ${nombre}`,
        descripcion: `Las ventas de "${nombre}" cayeron un ${Math.abs(delta).toFixed(1)}% respecto al período anterior.`,
        valor: dataCurrent.ventas,
        delta,
        accion: `Revisar operaciones y actividad comercial en la sucursal ${nombre}.`,
      });
    }
  }

  // Gastos creciendo más rápido que ventas
  if (deltaGastos > deltaVentas + 10 && deltaGastos > 5) {
    insights.push({
      id: nextId('gastos'),
      type: 'warning',
      severity: 'medium',
      titulo: 'Gastos creciendo más rápido que ventas',
      descripcion: `Los gastos crecieron ${deltaGastos.toFixed(1)}% mientras las ventas lo hicieron ${deltaVentas.toFixed(1)}%.`,
      valor: current.gastos,
      delta: deltaGastos,
      accion: 'Identificar y controlar los principales conductores del alza de gastos.',
    });
  }

  // Ticket promedio cayendo
  if (deltaTx > 0 && deltaVentas < deltaTx - 10) {
    const deltaTicket = pctDelta(current.ticketPromedio, previous.ticketPromedio);
    if (deltaTicket < -10) {
      insights.push({
        id: nextId('ticket'),
        type: 'warning',
        severity: 'low',
        titulo: 'Ticket promedio en descenso',
        descripcion: `El ticket promedio cayó un ${Math.abs(deltaTicket).toFixed(1)}% pese a mayor volumen de transacciones.`,
        valor: current.ticketPromedio,
        delta: deltaTicket,
        accion: 'Revisar mix de productos y estrategias de upselling.',
      });
    }
  }

  return insights;
}

// ── Handler principal ─────────────────────────────────────────────────────────

async function readPreviewData<T extends { ok: boolean }>(request: Promise<NextResponse>): Promise<T> {
  const response = await request;
  if (!response.ok) throw new Error('Lectura de la transición fallida.');
  const data = await response.json() as T;
  if (!data?.ok) throw new Error('La transición no devolvió datos válidos.');
  return data;
}

export async function GET(req: NextRequest) {
  const isolated = isIsolatedWorkspace();
  // Permitir llamadas internas desde el cron autenticadas con x-cron-secret
  const cronHeader = req.headers.get('x-cron-secret');
  const cronSecret = process.env.CRON_SECRET;
  const isCronCall = !isolated && cronSecret && cronHeader === cronSecret;
  const auth = isCronCall ? null : await requireAuth(req);
  if (auth instanceof NextResponse) return auth;
  const perms = getPermissions(auth?.user.role ?? ((req.headers.get('x-cron-role') ?? 'usuario') as Role));

  try {
    const { searchParams } = new URL(req.url);
    const fechaDesde = searchParams.get('fechaDesde') ?? '';
    const fechaHasta = searchParams.get('fechaHasta') ?? '';
    let sucursal     = searchParams.get('sucursal') ?? '';
    const tipo       = searchParams.get('tipo') ?? 'custom';
    let preview: ProductionPreview | null = null;
    let scope: RecordsBranch | null = null;
    if (isolated) {
      const actor = auth && getRecordsActor(auth.user);
      if (!actor) return recordsReply({ ok: false, error: 'Tu perfil no tiene acceso a los informes de la transición.' }, 403);
      const requested = resolveRecordsBranch(actor, sucursal || undefined);
      if (!requested.ok) {
        return recordsReply({ ok: false, error: 'No puedes consultar la sucursal solicitada.' }, requested.reason === 'outside-scope' ? 403 : 400);
      }
      scope = requested.branch;
      sucursal = scope === 'produccion' ? 'Producción' : (scope ? financialBranchName(scope) ?? '' : '');
      const cutovers = usesAnalysisFixtures() ? parseExpenseCutovers(process.env.GESTION_LOCALES_CORTE_GASTOS) : null;
      if (!cutovers) return recordsReply({ ok: false, error: 'La vista previa de informes no está configurada.' }, 503);
      if (!isCalendarDate(fechaDesde) || !isCalendarDate(fechaHasta) || fechaDesde > fechaHasta) {
        return recordsReply({ ok: false, error: 'El rango de fechas no es válido.' }, 400);
      }
      preview = { session: req.cookies.get(SESSION_COOKIE)?.value, cutovers };
    }

    // Validar fechas
    if (!fechaDesde || !fechaHasta) {
      return NextResponse.json(
        { ok: false, error: 'fechaDesde y fechaHasta son obligatorios (YYYY-MM-DD)' },
        { status: 400 },
      );
    }

    // Período anterior: calcular antes del fetch paralelo para incluirlo
    const duration     = daysBetween(fechaDesde, fechaHasta) + 1;
    const prevHastaStr = offsetDate(fechaDesde, -1);
    const prevDesdeStr = offsetDate(prevHastaStr, -(duration - 1));

    // Mes calendario completo que contiene fechaHasta. Si el informe se pide
    // a mitad de mes (ej. día 25), el gasto por sucursal queda acotado a esa
    // fecha — acá se arma el rango para mostrar, al lado, cómo va el
    // acumulado del mes completo (día 1 al último).
    const [hy, hm, hd]   = fechaHasta.split('-').map(Number);
    const ultimoDiaMes   = ultimoDiaDelMes(hy, hm);
    const cortaAntesDeFinDeMes = hd < ultimoDiaMes;
    const mesDesdeStr    = `${hy}-${String(hm).padStart(2, '0')}-01`;
    const mesHastaStr    = `${hy}-${String(hm).padStart(2, '0')}-${String(ultimoDiaMes).padStart(2, '0')}`;

    const emptyProduccion: ProduccionReportDataFull = { topProductos: [], totalPedidos: 0, ventasConectOca: 0, panExterno: 0, totalVentas: 0, gastos: 0, deudaPendiente: 0 };
    const includeProduction = !preview || scope === null || scope === 'produccion';
    const productionFor = (from: string, to: string) => {
      if (!includeProduction) return Promise.resolve(emptyProduccion);
      return preview ? fetchProduccionForReport(from, to, preview) : fetchProduccionForReport(from, to);
    };
    const enableLegacyExpenses = !preview && perms.canAccessGastoFijo;

    // Obtener datos en paralelo (cierre-caja, ventas, merma, producción actual+anterior, gasto fijo)
    const [ccResult, ventasResult, mermaResult, produccionCurrResult, produccionPrevResult, produccionMesCompletoResult, gastoFijoResult, gastoIndirectoResult, distribuidoraResult] = await Promise.allSettled([
      preview ? (scope === 'produccion' ? null : readPreviewData<CierreCajaResponse>(getCierreCaja(req))) : fetchCierreCajaData(),
      preview ? (scope === 'produccion' ? null : readPreviewData<VentasResponse>(getVentas(req))) : fetchVentasData(),
      preview ? fetchPreviewMermaForReport(preview.session, scope, fechaDesde, fechaHasta) : fetchMermaForReport(fechaDesde, fechaHasta),
      productionFor(fechaDesde, fechaHasta),
      productionFor(prevDesdeStr, prevHastaStr),
      // Sólo si hace falta: si fechaHasta ya es fin de mes, es la misma
      // consulta de arriba — no pegarle dos veces a Supabase por lo mismo.
      cortaAntesDeFinDeMes ? productionFor(mesDesdeStr, mesHastaStr) : null,
      enableLegacyExpenses ? fetchGastoFijoForReport(fechaDesde, fechaHasta) : { porLocal: [], totalGeneral: 0 } as GastoFijoData,
      enableLegacyExpenses ? fetchGastoIndirectoForReport(fechaDesde, fechaHasta) : { categorias: [], total: 0 } as GastoIndirectoData,
      preview ? null : fetchDistribuidoraForReport(fechaDesde, fechaHasta),
    ]);

    if (preview && [ccResult, ventasResult, mermaResult, produccionCurrResult, produccionPrevResult, produccionMesCompletoResult]
      .some(result => result.status === 'rejected')) {
      return recordsReply({ ok: false, error: 'No se pudieron cargar los datos de la transición para este informe.' }, 503);
    }

    const ccData      = ccResult.status      === 'fulfilled' ? ccResult.value      : null;
    const ventasData  = ventasResult.status  === 'fulfilled' ? ventasResult.value  : null;
    const mermaData   = mermaResult.status   === 'fulfilled' ? mermaResult.value   : { totalMerma: 0, porTipo: [], porLocal: [] } as MermaReportData;
    const produccionCurr = produccionCurrResult.status === 'fulfilled' ? produccionCurrResult.value : emptyProduccion;
    const produccionPrev = produccionPrevResult.status === 'fulfilled' ? produccionPrevResult.value : emptyProduccion;
    const produccionMesCompleto = produccionMesCompletoResult.status === 'fulfilled' ? produccionMesCompletoResult.value : null;
    const gastoFijoData      = gastoFijoResult.status      === 'fulfilled' ? gastoFijoResult.value      : { porLocal: [], totalGeneral: 0 } as GastoFijoData;
    const gastoIndirectoData = gastoIndirectoResult.status === 'fulfilled' ? gastoIndirectoResult.value : { categorias: [], total: 0 } as GastoIndirectoData;
    const distribuidoraData  = distribuidoraResult.status  === 'fulfilled' ? distribuidoraResult.value  : null;

    const registrosDiarios       = ccData?.registrosDiarios          ?? [];
    const registrosDiariosGastos = ventasData?.registrosDiariosGastos ?? [];
    const allProveedores         = preview && scope ? [] : (ventasData?.topProveedores ?? []);

    // Período actual
    const currDesde = toLocalDate(fechaDesde);
    const currHasta = (() => {
      const d = toLocalDate(fechaHasta);
      if (!d) return null;
      return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
    })();

    const prevDesde = toLocalDate(prevDesdeStr);
    const prevHasta = (() => {
      const d = toLocalDate(prevHastaStr);
      if (!d) return null;
      return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
    })();

    // Calcular métricas
    const current  = calcMetrics(registrosDiarios, registrosDiariosGastos, currDesde, currHasta, sucursal, allProveedores);
    const previous = calcMetrics(registrosDiarios, registrosDiariosGastos, prevDesde, prevHasta, sucursal, allProveedores);

    // Inyectar "Producción" en el global o en su informe de staging.
    const showProduction = !sucursal || (preview && scope === 'produccion');
    if (showProduction) {
      addProductionToMetrics(current, produccionCurr, preview !== null);
      addProductionToMetrics(previous, produccionPrev, preview !== null);
    }

    // Gasto del mes calendario completo por sucursal — sólo tiene sentido
    // mostrarlo cuando el corte pedido no llega a fin de mes (ver arriba).
    // No se suma a current.gastos ni a ningún total: es sólo referencia, para
    // comparar "lo que va" contra "cómo termina siendo el mes".
    if (cortaAntesDeFinDeMes) {
      const mesDesde = toLocalDate(mesDesdeStr);
      const mesHasta = (() => {
        const d = toLocalDate(mesHastaStr);
        if (!d) return null;
        return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
      })();
      const gastosMesPorSucursal = sumGastosPorSucursal(registrosDiariosGastos, mesDesde, mesHasta, sucursal);
      for (const [nombre, monto] of Object.entries(gastosMesPorSucursal)) {
        if (!current.porSucursal[nombre]) current.porSucursal[nombre] = { ventas: 0, gastos: 0, margen: 0, transacciones: 0 };
        current.porSucursal[nombre].gastosMesCompleto = monto;
      }
      if (showProduction && produccionMesCompleto && (preview ? produccionMesCompleto.gastos !== 0 : produccionMesCompleto.gastos > 0) && current.porSucursal['Producción']) {
        current.porSucursal['Producción'].gastosMesCompleto = produccionMesCompleto.gastos;
      }
    }

    // Distribuidora: cruzar su gasto externo con lo que los locales le compraron.
    // Bloque informativo — nada de esto se suma a current/previous.
    const distribuidoraReport: DistribuidoraReportData | null = distribuidoraData && (() => {
      const porLocalMap: Record<string, number> = {};
      let traspaso = 0;
      for (const r of registrosDiariosGastos) {
        if (normalizeProveedorName(r.proveedor) !== 'Distribuidora Oca') continue;
        const d = toLocalDate(r.fecha);
        if (!filterByDateRange(d, currDesde, currHasta)) continue;
        if (sucursal && r.sucursal !== sucursal) continue;
        traspaso += r.monto;
        porLocalMap[r.sucursal] = (porLocalMap[r.sucursal] ?? 0) + r.monto;
      }
      return {
        ...distribuidoraData,
        traspasoALocales: traspaso,
        porLocal: Object.entries(porLocalMap)
          .map(([local, monto]) => ({ local, monto }))
          .sort((a, b) => b.monto - a.monto),
      };
    })();

    // Deltas porcentuales
    const deltaVentas = pctDelta(current.ventas, previous.ventas);
    const deltaGastos = pctDelta(current.gastos, previous.gastos);
    const deltaMargen = pctDelta(current.margen, previous.margen);
    const deltaTx     = pctDelta(current.transacciones, previous.transacciones);

    // Tendencia global
    const tendencia: 'up' | 'down' | 'flat' =
      deltaVentas > 5 ? 'up' : deltaVentas < -5 ? 'down' : 'flat';

    // Insights
    const insights = generateInsights(current, previous, deltaVentas, deltaGastos, deltaMargen, deltaTx);

    // Proyección de ventas — solo cuando el período termina en el mes actual y el mes no está completo
    const now = new Date();
    const mesActual = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const esMesActual = fechaHasta.startsWith(mesActual);
    const diasConData = current.porDia.filter(d => d.ventas > 0).length || 1;
    const promedioDiario = current.ventas / diasConData;
    const fechaHastaDate = toLocalDate(fechaHasta) ?? new Date();
    const diasTotalesMes = new Date(fechaHastaDate.getFullYear(), fechaHastaDate.getMonth() + 1, 0).getDate();
    const diaDelMes = fechaHastaDate.getDate();
    const diasRestantesMes = Math.max(diasTotalesMes - diaDelMes, 0);
    const duracionPeriodo = daysBetween(fechaDesde, fechaHasta) + 1;
    const porSucursalProyeccion = Object.entries(current.porSucursal).map(([nombre, data]) => {
      const promLocal = data.ventas / diasConData;
      return {
        nombre,
        ventasActuales: data.ventas,
        promedioDiario: promLocal,
        ventasProyectadasMes: data.ventas + promLocal * diasRestantesMes,
      };
    }).sort((a, b) => b.ventasActuales - a.ventasActuales);

    const proyeccion = (esMesActual && diasRestantesMes > 0) ? {
      diasTranscurridos: diasConData,
      promedioDiario,
      diasRestantesMes,
      diasTotalesMes,
      diaDelMes,
      ventasProyectadasMes: current.ventas + promedioDiario * diasRestantesMes,
      duracionPeriodo,
      ventasProyectadasSiguiente: promedioDiario * duracionPeriodo,
      porSucursal: porSucursalProyeccion,
    } : null;

    return NextResponse.json({
      ok: true,
      ...(preview ? { vistaPrevia: true, ...(includeProduction ? { origenVentasProduccion: 'ficticio' } : {}) } : {}),
      filters: { fechaDesde, fechaHasta, sucursal, tipo },
      generatedAt: new Date().toISOString(),
      periodoAnterior: { fechaDesde: prevDesdeStr, fechaHasta: prevHastaStr },
      current,
      previous,
      deltaVentas,
      deltaGastos,
      deltaMargen,
      deltaTx,
      tendencia,
      insights,
      mermaData,
      produccionData: produccionCurr,
      deudaPendienteProduccion: produccionCurr.deudaPendiente,
      gastoFijoData,
      gastoIndirectoData,
      distribuidoraData: distribuidoraReport,
      proyeccion,
      cortaAntesDeFinDeMes,
    }, preview ? { headers: { 'Cache-Control': 'private, no-store' } } : undefined);
  } catch (error: unknown) {
    if (isolated) return recordsReply({ ok: false, error: 'No se pudieron cargar los datos de la transición para este informe.' }, 503);
    const message = error instanceof Error ? error.message : 'Error desconocido';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
