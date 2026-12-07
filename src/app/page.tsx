'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { Store, Receipt, TrendingUp, Building2, Calendar, ChevronDown, X, GitCompare } from 'lucide-react';
import { ComparisonPanel } from '@/components/ui/ComparisonPanel';
import clsx from 'clsx';
import Header from '@/components/layout/Header';
import DailyPerformanceChart from '@/components/dashboard/DailyPerformanceChart';
import DistributionTreemap from '@/components/dashboard/DistributionTreemap';
import ResumenSucursales from '@/components/dashboard/ResumenSucursales';
import PaymentBreakdown from '@/components/dashboard/PaymentBreakdown';
import KPICard from '@/components/kpis/KPICard';
import Skeleton from '@/components/ui/Skeleton';
import TopProgressBar from '@/components/ui/TopProgressBar';
import SucursalFilter from '@/components/ui/SucursalFilter';
import DateRangeCalendar from '@/components/ui/DateRangeCalendar';
import type { DashboardFilters } from '@/types';
import { getLocalRestriction } from '@/lib/session-client';
import type { CierreCajaResponse, VentasResponse } from '@/types/api';
import { toast } from '@/components/ui/Toast';
import { PeriodSelect } from '@/components/ui/PeriodSelect';
import { getSucursalColor, getSucursalConfig, sortSucursales } from '@/config/sucursales';
import { hoyISOChile, esMesActualChile, esMesFuturoChile } from '@/lib/date-utils';

const MESES_SHORT = ['', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const MESES_FULL: Record<string, string> = {
  '01': 'Enero', '02': 'Febrero', '03': 'Marzo', '04': 'Abril',
  '05': 'Mayo', '06': 'Junio', '07': 'Julio', '08': 'Agosto',
  '09': 'Septiembre', '10': 'Octubre', '11': 'Noviembre', '12': 'Diciembre',
};

function formatCLPInt(v: number) {
  return '$' + Math.round(v).toLocaleString('es-CL');
}
function mesLabel(key: string) {
  const [anio, mes] = key.split('-');
  return (MESES_FULL[mes] ?? mes) + ' ' + anio;
}

const defaultFilters: DashboardFilters = { fechaInicio: '', fechaFin: '', sucursales: [], vista: 'overview' };
type ProductionSummary = {
  ventas: number;
  gastosHastaHoy: number;
  gastosFinDeMes: number;
  /**
   * El gasto de arriba, partido según la mezcla de ventas. `costoVentaExterna`
   * es la porción que produjo el pan vendido afuera: no la anotó nadie más, así
   * que es la única que suma al gasto del grupo. `costoReferencial` produjo lo
   * que compraron las sucursales, que ya lo tienen en sus Facturas.
   */
  costoVentaExternaHastaHoy: number;
  costoVentaExternaFinDeMes: number;
  costoReferencialHastaHoy: number;
  costoReferencialFinDeMes: number;
  /**
   * Venta de la rama Distribuidora por ConectOca. Viene de /api/produccion-data
   * porque sus pedidos se cargan bajo el mismo business_id que Producción. Es
   * intercompañía: solo se muestra como referencia, nunca suma.
   */
  ventasDistribuidora: number;
};

function ssGet(key: string, fallback: string): string {
  try { return sessionStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function ssGetJSON<T>(key: string, fallback: T): T {
  try { const v = sessionStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
}

export default function DashboardPage() {
  const [filters, setFilters]   = useState<DashboardFilters>(defaultFilters);
  const [mesFiltro, setMesFiltro] = useState<string>('');
  const [fechaDesde, setFechaDesde] = useState('');
  const [fechaHasta, setFechaHasta] = useState('');
  const [modoFiltro, setModoFiltro] = useState<'mes' | 'dia'>('mes');
  const [dateOpen, setDateOpen] = useState(false);
  const [mesComp, setMesComp]       = useState('');
  const [selectedSucursales, setSelectedSucursales] = useState<string[]>([]);
  const [isLocalRole, setIsLocalRole] = useState(false);
  const [compOn, setCompOn]         = useState(false);
  const [modoGastos, setModoGastos] = useState<'total' | 'hastaHoy'>('total');
  const [compareType, setCompareType] = useState<'mes' | 'local'>('mes');
  const [localA, setLocalA]         = useState('');
  const [localB, setLocalB]         = useState('');
  const dateRef = useRef<HTMLDivElement>(null);
  const [ccData, setCcData]     = useState<CierreCajaResponse | null>(null);
  const [vData, setVData]       = useState<VentasResponse | null>(null);
  const [loading, setLoading]   = useState(true);
  const [produccionSummary, setProduccionSummary] = useState<ProductionSummary | null>(null);
  // Distribuidora aporta solo gastos: vende a costo a los locales (sin
  // margen), así que no hay venta propia que valga la pena trackear — ver
  // distribuidora-data/route.ts.
  const [distribuidoraGastos, setDistribuidoraGastos] = useState<{ hastaHoy: number; finDeMes: number }>({ hastaHoy: 0, finDeMes: 0 });
  // Venta EXTERNA de Producción por mes (todos los meses, no solo el
  // filtrado). Alimenta el gráfico "Ventas vs Gastos — Por Mes" y la línea de
  // Producción en "comparar por sucursal". Su gasto ya no se guarda: dejó de
  // sumar a ningún total (es referencial, igual que Distribuidora).
  const [produccionPorMes, setProduccionPorMes] = useState<Record<string, number>>({});

  // Total de sucursales disponibles (de Cierre de Caja) — se calcula temprano
  // porque `computed`, `computedDateRange`, `computedComp` y el efecto de
  // fetch de producción/distribuidora lo necesitan para tratar "las 4
  // sucursales elegidas a mano" igual que "Todas" (array vacío): mismo total,
  // mismo resultado, sin importar cómo llegó el usuario ahí.
  const totalSucursales = useMemo(() => Object.keys(ccData?.porLocal ?? {}).length, [ccData]);

  // Aplicar restricción de local si el rol es 'local'
  useEffect(() => {
    const localRestriccion = getLocalRestriction();
    if (localRestriccion) {
      setIsLocalRole(true);
      setFilters(f => ({ ...f, sucursales: [localRestriccion] }));
    }
  }, []);

  // Restaurar estado desde sessionStorage tras el primer render (evita hydration mismatch)
  useEffect(() => {
    const localRestriccion = getLocalRestriction();
    if (localRestriccion) return; // no restaurar sessionStorage si hay restricción de local
    const restored = ssGetJSON('dash_filters', defaultFilters);
    // Compatibilidad hacia atrás: tabs que quedaron abiertas desde antes de este
    // cambio pueden tener persistido el shape viejo (`sucursal: string`, sin
    // `sucursales`). Forzar `sucursales` a array evita un crash aguas abajo
    // (computed/computedDateRange/computedComp leen `.length`); no se intenta
    // migrar el valor viejo, cae a "Todas" (array vacío).
    setFilters({
      ...defaultFilters,
      ...restored,
      sucursales: Array.isArray((restored as { sucursales?: unknown }).sucursales)
        ? (restored as DashboardFilters).sucursales
        : [],
    });
    setMesFiltro(ssGet('dash_mesFiltro', ''));
    setFechaDesde(ssGet('dash_fechaDesde', ''));
    setFechaHasta(ssGet('dash_fechaHasta', ''));
    setModoFiltro(ssGet('dash_modoFiltro', 'mes') as 'mes' | 'dia');
    setMesComp(ssGet('dash_mesComp', ''));
    setCompOn(ssGet('dash_compOn', 'false') === 'true');
    setModoGastos(ssGet('dash_modoGastos', 'total') as 'total' | 'hastaHoy');
    setCompareType(ssGet('dash_compareType', 'mes') as 'mes' | 'local');
    setLocalA(ssGet('dash_localA', ''));
    setLocalB(ssGet('dash_localB', ''));
  }, []);

  // Persistir filtros en sessionStorage
  useEffect(() => { try { sessionStorage.setItem('dash_filters', JSON.stringify(filters)); } catch {} }, [filters]);
  useEffect(() => { try { sessionStorage.setItem('dash_mesFiltro', mesFiltro); } catch {} }, [mesFiltro]);
  useEffect(() => { try { sessionStorage.setItem('dash_modoFiltro', modoFiltro); } catch {} }, [modoFiltro]);
  useEffect(() => { try { sessionStorage.setItem('dash_fechaDesde', fechaDesde); } catch {} }, [fechaDesde]);
  useEffect(() => { try { sessionStorage.setItem('dash_fechaHasta', fechaHasta); } catch {} }, [fechaHasta]);
  useEffect(() => { try { sessionStorage.setItem('dash_compOn', String(compOn)); } catch {} }, [compOn]);
  useEffect(() => { try { sessionStorage.setItem('dash_modoGastos', modoGastos); } catch {} }, [modoGastos]);
  useEffect(() => { try { sessionStorage.setItem('dash_compareType', compareType); } catch {} }, [compareType]);
  useEffect(() => { try { sessionStorage.setItem('dash_mesComp', mesComp); } catch {} }, [mesComp]);
  useEffect(() => { try { sessionStorage.setItem('dash_localA', localA); } catch {} }, [localA]);
  useEffect(() => { try { sessionStorage.setItem('dash_localB', localB); } catch {} }, [localB]);
  useEffect(() => { try { const v = ssGetJSON<string[]>('dash_selectedSucursales', []); if (v.length) setSelectedSucursales(v); } catch {} }, []);
  useEffect(() => { try { sessionStorage.setItem('dash_selectedSucursales', JSON.stringify(selectedSucursales)); } catch {} }, [selectedSucursales]);

  useEffect(() => {
    Promise.all([
      fetch('/api/cierre-caja').then(r => r.json()),
      fetch('/api/ventas').then(r => r.json()),
    ]).then(([cc, v]: [CierreCajaResponse, VentasResponse]) => {
      setCcData(cc);
      setVData(v);
      if (cc.mesesDisponibles?.length) {
        const sorted = [...cc.mesesDisponibles].sort();
        const saved = ssGet('dash_mesFiltro', '');
        if (!saved || !sorted.includes(saved)) {
          const ultimo = sorted.at(-1);
          if (ultimo) setMesFiltro(ultimo);
        }
      }
    }).catch(() => toast('Error cargando datos', 'error'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    // Elegir las 4 sucursales a mano equivale a no filtrar (mismo total que
    // "Todas"): en ambos casos hay que traer producción/distribuidora.
    const filtroActivo = filters.sucursales.length > 0 && filters.sucursales.length < totalSucursales;
    if (filtroActivo) {
      return;
    }

    const params = new URLSearchParams({ local: 'todos' });
    if (modoFiltro === 'dia') {
      if (!fechaDesde || !fechaHasta) {
        return;
      }
      params.set('fechaDesde', fechaDesde);
      params.set('fechaHasta', fechaHasta);
    } else {
      if (!mesFiltro) {
        return;
      }
      params.set('mesDesde', mesFiltro);
      params.set('mesHasta', mesFiltro);
    }

    let cancelled = false;
    fetch(`/api/produccion-data?${params}`)
      .then(r => r.json())
      .then(d => {
        if (cancelled) return;
        if (!d?.ok) {
          setProduccionSummary(null);
          return;
        }
        setProduccionSummary({
          ventas: d.kpi?.totalVentas ?? 0,
          gastosHastaHoy: d.kpi?.totalCostos ?? 0,
          gastosFinDeMes: d.finDeMes?.kpi?.totalCostos ?? (d.kpi?.totalCostos ?? 0),
          costoVentaExternaHastaHoy: d.kpi?.costoVentaExterna ?? 0,
          costoVentaExternaFinDeMes: d.finDeMes?.kpi?.costoVentaExterna ?? (d.kpi?.costoVentaExterna ?? 0),
          costoReferencialHastaHoy: d.kpi?.costoReferencial ?? 0,
          costoReferencialFinDeMes: d.finDeMes?.kpi?.costoReferencial ?? (d.kpi?.costoReferencial ?? 0),
          ventasDistribuidora: d.kpi?.ventasDistribuidora ?? 0,
        });
      })
      .catch(() => {
        if (!cancelled) setProduccionSummary(null);
      });

    // Distribuidora: solo gastos. Si SHEET_DISTRIBUIDORA_ID no está configurada
    // la ruta responde 503 y queda en 0, sin romper el resto del panel.
    //
    // A propósito SIN `incluirConectOca`: de toda la respuesta acá se leen dos
    // números (kpi.totalGastos y finDeMes.kpi.totalGastos), que salen de la
    // planilla. Pedir los bloques de ConectOca haría que cada carga del
    // dashboard barriera orders/order_items y el catálogo entero para nada.
    fetch(`/api/distribuidora-data?${params}`)
      .then(r => r.json())
      .then(d => {
        if (cancelled) return;
        setDistribuidoraGastos(d?.ok
          ? { hastaHoy: d.kpi?.totalGastos ?? 0, finDeMes: d.finDeMes?.kpi?.totalGastos ?? (d.kpi?.totalGastos ?? 0) }
          : { hastaHoy: 0, finDeMes: 0 });
      })
      .catch(() => {
        if (!cancelled) setDistribuidoraGastos({ hastaHoy: 0, finDeMes: 0 });
      });

    return () => { cancelled = true; };
  }, [filters.sucursales, modoFiltro, mesFiltro, fechaDesde, fechaHasta, totalSucursales]);

  // Cierra el date picker al hacer click fuera
  useEffect(() => {
    if (!dateOpen) return;
    function handler(e: MouseEvent) {
      if (dateRef.current && !dateRef.current.contains(e.target as Node)) setDateOpen(false);
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [dateOpen]);

  // ── Meses disponibles para el selector de período ────────────────────────
  // `ccData.mesesDisponibles` sólo trae meses con ventas cerradas — un mes
  // futuro (ej. octubre con facturas ya cargadas por su vencimiento) nunca
  // tiene ventas, así que quedaba invisible acá aunque sí hubiera gastos
  // cargados para ese mes (ver `finDeMes.gastosPorMes`, que no corta por
  // hoy). Se unen ambas fuentes para que el mes sea seleccionable.
  const mesesDisponiblesCombinados = useMemo(() => {
    const set = new Set<string>(ccData?.mesesDisponibles ?? []);
    for (const k of Object.keys(vData?.finDeMes?.gastosPorMes ?? vData?.gastosPorMes ?? {})) set.add(k);
    return [...set].sort();
  }, [ccData, vData]);

  // ── Variante activa de gastos (Total / Hasta hoy) ────────────────────────
  // El toggle sólo se muestra en modo "mes" y sobre el mes en curso; en
  // cualquier otro caso (mes cerrado, "Todos los meses", o modo rango de
  // fechas) el modo efectivo es siempre 'hastaHoy', sin importar el último
  // valor guardado en modoGastos. Cada useMemo que lo necesita deriva su
  // propia copia adentro del callback (para no romper la memoización que
  // valida el React Compiler); esta expresión debe quedar idéntica a la del
  // guard de render del botón, más abajo.

  // ── Cálculos del dashboard (memoizados) ──────────────────────────────────
  const computed = useMemo(() => {
    if (!ccData?.ok) return null;
    const modoEfectivo: 'total' | 'hastaHoy' =
      modoFiltro !== 'mes' ? 'hastaHoy'
      : esMesFuturoChile(mesFiltro) ? 'total'
      : esMesActualChile(mesFiltro) ? modoGastos
      : 'hastaHoy';
    const gastosPorMesActivo         = modoEfectivo === 'total' ? (vData?.finDeMes?.gastosPorMes ?? vData?.gastosPorMes ?? {})                 : (vData?.gastosPorMes ?? {});
    const porSucursalActivo          = modoEfectivo === 'total' ? (vData?.finDeMes?.porSucursal ?? vData?.porSucursal ?? {})                   : (vData?.porSucursal ?? {});
    const gastosPorMesSucursalActivo = modoEfectivo === 'total' ? (vData?.finDeMes?.gastosPorMesSucursal ?? vData?.gastosPorMesSucursal ?? {}) : (vData?.gastosPorMesSucursal ?? {});
    const totalGastosVentasActivo    = modoEfectivo === 'total' ? (vData?.finDeMes?.kpi?.totalGastos ?? vData?.kpi?.totalGastos ?? 0)          : (vData?.kpi?.totalGastos ?? 0);
    const produccionGastosActivo     = modoEfectivo === 'total' ? (produccionSummary?.gastosFinDeMes ?? 0)                                     : (produccionSummary?.gastosHastaHoy ?? 0);
    const produccionCostoExternoActivo     = modoEfectivo === 'total' ? (produccionSummary?.costoVentaExternaFinDeMes ?? 0)                    : (produccionSummary?.costoVentaExternaHastaHoy ?? 0);
    const produccionCostoReferencialActivo = modoEfectivo === 'total' ? (produccionSummary?.costoReferencialFinDeMes ?? 0)                     : (produccionSummary?.costoReferencialHastaHoy ?? 0);
    const distribuidoraGastosActivo  = modoEfectivo === 'total' ? distribuidoraGastos.finDeMes                                                 : distribuidoraGastos.hastaHoy;

    const { porLocal, porLocalMes, chartData, mesesDisponibles } = ccData;
    const gastosPorMes = gastosPorMesActivo;

    const registrosDiarios = vData?.registrosDiariosGastos ?? [];
    // `referencial` es el gasto que se muestra pero NO suma al total del grupo
    // (todo Distribuidora, y la parte de Producción que ya anotó el local).
    // Misma forma que la prop de ResumenSucursales y que la declaración de
    // `computedDateRange`.
    const gastosPorSucursal: Record<string, { gastos: number; referencial?: number }> = {};
    // Cuánto de ese gasto fue comprarle pan a Producción. Alimenta el toggle
    if (mesFiltro && registrosDiarios.length > 0) {
      // registrosDiariosGastos viene sin filtrar del server — cortar "hasta
      // hoy" para que este desglose por sucursal sume lo mismo que
      // gastosPorMes (ya corregido en /api/ventas), y no vuelva a inflar el
      // mes en curso con facturas de días que todavía no pasaron.
      const hoyISO = hoyISOChile();
      for (const r of registrosDiarios) {
        if (!r.fecha || r.fecha.slice(0, 7) !== mesFiltro) continue;
        if (modoEfectivo === 'hastaHoy' && r.fecha > hoyISO) continue;
        if (!gastosPorSucursal[r.sucursal]) gastosPorSucursal[r.sucursal] = { gastos: 0 };
        gastosPorSucursal[r.sucursal].gastos += r.monto;
      }
    } else {
      for (const [suc, d] of Object.entries(porSucursalActivo)) {
        gastosPorSucursal[suc] = { gastos: d.gastos };
      }
    }

    const sucursales = filters.sucursales;
    // Elegir las 4 sucursales a mano equivale a "Todas" (array vacío): mismo
    // total pre-agregado, sin caer al camino que suma por sucursal y pierde
    // producción/distribuidora.
    const filtroActivo = sucursales.length > 0 && sucursales.length < totalSucursales;
    const hasMes = !!mesFiltro;

    let ventasPorLocal: Record<string, number> = {};
    for (const local of Object.keys(porLocal)) {
      ventasPorLocal[local] = hasMes
        ? (porLocalMes[local]?.[mesFiltro]?.ventas ?? 0)
        : porLocal[local].ventas;
    }
    if (filtroActivo) {
      ventasPorLocal = Object.fromEntries(sucursales.map(s => [s, ventasPorLocal[s] ?? 0]));
    } else if (produccionSummary && (produccionSummary.ventas > 0 || produccionGastosActivo > 0)) {
      ventasPorLocal['Producción'] = produccionSummary.ventas;
      // El gasto va partido: la parte que produjo el pan externo suma al
      // grupo, la que produjo el pan de las sucursales queda referencial
      // (ellas ya la anotaron). Ver prorratearGastoProduccion.
      gastosPorSucursal['Producción'] = {
        gastos: produccionCostoExternoActivo,
        referencial: produccionCostoReferencialActivo,
      };
    }

    // Distribuidora no transforma nada: traspasa a costo, así que lo que
    // compró a terceros es exactamente lo que el local le pagó y ya está en
    // las Facturas del local. Va entera como referencial, sin parte que sume.
    if (!filtroActivo && distribuidoraGastosActivo > 0) {
      gastosPorSucursal['Distribuidora'] = { gastos: 0, referencial: distribuidoraGastosActivo };
    }

    const totalVentas = Object.values(ventasPorLocal).reduce((s, v) => s + v, 0);

    const gastosPorMesSucursal = gastosPorMesSucursalActivo;
    let totalGastos = 0;
    if (!filtroActivo) {
      totalGastos = hasMes ? (gastosPorMes[mesFiltro] ?? 0) : totalGastosVentasActivo;
    } else if (hasMes) {
      totalGastos = sucursales.reduce((s, suc) => s + (gastosPorMesSucursal[suc]?.[mesFiltro] ?? 0), 0);
    } else {
      totalGastos = sucursales.reduce((s, suc) => s + (porSucursalActivo[suc]?.gastos ?? 0), 0);
    }
    // De Producción entra SOLO el costo del pan que vendió afuera: ese ingreso
    // sí está en las ventas del grupo y nadie más anotó lo que costó
    // producirlo. El resto de sus insumos, y todo el gasto de Distribuidora,
    // quedan afuera: ya están en las Facturas del local que les compró
    // (proveedores "Panadería y Pastelería" y "Distribuidora Oca", ver
    // normalizeProveedorName), y sumarlos contaría el mismo costo dos veces.
    if (!filtroActivo) totalGastos += produccionCostoExternoActivo;

    const margen = totalVentas > 0 ? ((totalVentas - totalGastos) / totalVentas) * 100 : null;

    const distribucion = Object.entries(ventasPorLocal)
      .filter(([, v]) => v > 0)
      .sort(([, a], [, b]) => b - a)
      .map(([nombre, valor], i) => ({
        nombre, valor,
        porcentaje: totalVentas > 0 ? Math.round((valor / totalVentas) * 100) : 0,
        color: getSucursalColor(nombre, i),
      }));

    const realChartData = mesesDisponibles.map((key, i) => {
      const mes = parseInt(key.split('-')[1], 10);
      let ventas = !filtroActivo
        ? (chartData[i]?.ventas ?? 0)
        : sucursales.reduce((s, suc) => s + (porLocalMes[suc]?.[key]?.ventas ?? 0), 0);
      const gastos = !filtroActivo
        ? (gastosPorMes[key] ?? 0)
        : sucursales.reduce((s, suc) => s + (gastosPorMesSucursal[suc]?.[key] ?? 0), 0);
      if (!filtroActivo) {
        // Mismo criterio que las tarjetas KPI: solo la venta EXTERNA de
        // Producción. Su gasto no se suma — es referencial, ya contado en las
        // Facturas del local, igual que Distribuidora.
        ventas += produccionPorMes[key] ?? 0;
      }
      return { dia: MESES_SHORT[mes] + ' ' + key.split('-')[0], ventas, gastos };
    });

    let medioPagoMontos = {
      efectivo: ccData.kpi?.totalEfectivo ?? 0,
      tarjeta:  ccData.kpi?.totalTarjeta  ?? 0,
      transf:   ccData.kpi?.totalTransf   ?? 0,
    };
    if (filtroActivo) {
      let ef = 0, tar = 0, tr = 0;
      for (const suc of sucursales) {
        const s = hasMes ? porLocalMes[suc]?.[mesFiltro] : porLocal[suc];
        if (s) { ef += s.efectivo; tar += s.tarjeta; tr += s.transf; }
      }
      medioPagoMontos = { efectivo: ef, tarjeta: tar, transf: tr };
    } else if (hasMes) {
      let ef = 0, tar = 0, tr = 0;
      for (const local of Object.keys(porLocal)) {
        const s = porLocalMes[local]?.[mesFiltro];
        if (s) { ef += s.efectivo; tar += s.tarjeta; tr += s.transf; }
      }
      medioPagoMontos = { efectivo: ef, tarjeta: tar, transf: tr };
    }

    return {
      totalVentas, totalGastos, margen, distribucion, realChartData,
      topSucursal: distribucion[0] ?? null,
      medioPago: medioPagoMontos,
      gastosPorSucursal,
    };
  }, [ccData, vData, filters.sucursales, mesFiltro, modoFiltro, modoGastos, produccionSummary, distribuidoraGastos, totalSucursales, produccionPorMes]);

  // ── Filtro por rango de días (calcula sobre registros diarios) ───────────
  const computedDateRange = useMemo(() => {
    if (modoFiltro !== 'dia' || (!fechaDesde && !fechaHasta)) return null;
    if (!ccData?.ok) return null;
    // Acá modoFiltro ya está narrowed a 'dia', así que la regla compartida
    // (`modoFiltro === 'mes' && esMesActualChile(mesFiltro) ? modoGastos :
    // 'hastaHoy'`, ver `computed`) siempre resuelve a 'hastaHoy': el toggle no
    // aplica en modo rango de fechas.
    const produccionGastosActivo           = produccionSummary?.gastosHastaHoy ?? 0;
    const produccionCostoExternoActivo     = produccionSummary?.costoVentaExternaHastaHoy ?? 0;
    const produccionCostoReferencialActivo = produccionSummary?.costoReferencialHastaHoy ?? 0;
    const distribuidoraGastosActivo = distribuidoraGastos.hastaHoy;
    const sucursales = filters.sucursales;
    const filtroActivo = sucursales.length > 0 && sucursales.length < totalSucursales;
    const dias     = (ccData as any).registrosDiarios ?? [];
    const gastosDias = vData?.registrosDiariosGastos ?? [];

    const ventasPorLocal: Record<string, number> = {};
    let ef = 0, tar = 0, tr = 0;
    for (const r of dias) {
      if (!r.fecha) continue;
      if (fechaDesde && r.fecha < fechaDesde) continue;
      if (fechaHasta && r.fecha > fechaHasta) continue;
      if (filtroActivo && !sucursales.includes(r.local)) continue;
      ventasPorLocal[r.local] = (ventasPorLocal[r.local] ?? 0) + r.ventas;
      ef += r.efectivo ?? 0; tar += r.tarjeta ?? 0; tr += r.transf ?? 0;
    }
    const gastosPorSucursal: Record<string, { gastos: number; referencial?: number }> = {};
    let totalGastos = 0;
    for (const r of gastosDias) {
      if (!r.fecha) continue;
      if (fechaDesde && r.fecha < fechaDesde) continue;
      if (fechaHasta && r.fecha > fechaHasta) continue;
      if (filtroActivo && !sucursales.includes(r.sucursal)) continue;
      totalGastos += r.monto;
      if (r.sucursal) {
        if (!gastosPorSucursal[r.sucursal]) gastosPorSucursal[r.sucursal] = { gastos: 0 };
        gastosPorSucursal[r.sucursal].gastos += r.monto;
      }
    }
    // Mismo criterio que en `computed`: de Producción suma solo el costo del
    // pan vendido afuera; el resto y todo Distribuidora quedan referenciales.
    if (!filtroActivo && produccionSummary && (produccionSummary.ventas > 0 || produccionGastosActivo > 0)) {
      ventasPorLocal['Producción'] = produccionSummary.ventas;
      gastosPorSucursal['Producción'] = {
        gastos: produccionCostoExternoActivo,
        referencial: produccionCostoReferencialActivo,
      };
      totalGastos += produccionCostoExternoActivo;
    }
    if (!filtroActivo && distribuidoraGastosActivo > 0) {
      gastosPorSucursal['Distribuidora'] = { gastos: 0, referencial: distribuidoraGastosActivo };
    }
    const totalVentas = Object.values(ventasPorLocal).reduce((s, v) => s + v, 0);
    const margen = totalVentas > 0 ? ((totalVentas - totalGastos) / totalVentas) * 100 : null;
    const distribucion = Object.entries(ventasPorLocal)
      .filter(([, v]) => v > 0).sort(([, a], [, b]) => b - a)
      .map(([nombre, valor], i) => ({
        nombre, valor,
        porcentaje: totalVentas > 0 ? Math.round((valor / totalVentas) * 100) : 0,
        color: getSucursalColor(nombre, i),
      }));
    return {
      totalVentas, totalGastos, margen, distribucion, gastosPorSucursal,
      realChartData: computed?.realChartData ?? [],
      topSucursal: distribucion[0] ?? null,
      medioPago: { efectivo: ef, tarjeta: tar, transf: tr },
    };
  }, [ccData, vData, fechaDesde, fechaHasta, modoFiltro, filters.sucursales, computed, produccionSummary, distribuidoraGastos, totalSucursales]);

  // ── Datos activos (rango de días tiene prioridad sobre mes) ──────────────
  const activeData = computedDateRange ?? computed;

  // ── Comparación de período ────────────────────────────────────────────────
  const computedComp = useMemo(() => {
    if (!compOn || compareType !== 'mes' || !mesComp || !ccData?.ok) return null;
    const { porLocal, porLocalMes } = ccData;
    const gastosPorMes = vData?.gastosPorMes ?? {};
    const gastosPorMesSucursal = vData?.gastosPorMesSucursal ?? {};
    const sucursales = filters.sucursales;
    const filtroActivo = sucursales.length > 0 && sucursales.length < totalSucursales;

    let totalVentas = 0;
    for (const local of Object.keys(porLocal)) {
      if (filtroActivo && !sucursales.includes(local)) continue;
      totalVentas += porLocalMes[local]?.[mesComp]?.ventas ?? 0;
    }
    const totalGastos = !filtroActivo
      ? (gastosPorMes[mesComp] ?? 0)
      : sucursales.reduce((s, suc) => s + (gastosPorMesSucursal[suc]?.[mesComp] ?? 0), 0);

    return { totalVentas, totalGastos };
  }, [ccData, vData, mesComp, compOn, compareType, filters.sucursales, totalSucursales]);

  // ── Comparación de locales (mismo período) ────────────────────────────────
  const computedCompLocal = useMemo(() => {
    if (!compOn || compareType !== 'local' || !localA || !localB || !ccData?.ok) return null;
    const { porLocalMes, porLocal } = ccData;
    // Misma derivación que en `computed`: si no, comparar locales sobre el mes
    // en curso mostraría gastos "hasta hoy" mientras el KPI de arriba muestra
    // el total del mes.
    const modoEfectivo: 'total' | 'hastaHoy' =
      modoFiltro !== 'mes' ? 'hastaHoy'
      : esMesFuturoChile(mesFiltro) ? 'total'
      : esMesActualChile(mesFiltro) ? modoGastos
      : 'hastaHoy';
    const gastosPorMesSucursal = modoEfectivo === 'total'
      ? (vData?.finDeMes?.gastosPorMesSucursal ?? vData?.gastosPorMesSucursal ?? {})
      : (vData?.gastosPorMesSucursal ?? {});
    const mes = mesFiltro;

    const getData = (local: string) => {
      const totalVentas = mes
        ? (porLocalMes[local]?.[mes]?.ventas ?? 0)
        : Object.values(porLocalMes[local] ?? {}).reduce((s, m) => s + m.ventas, 0);
      const totalGastos = mes
        ? (gastosPorMesSucursal[local]?.[mes] ?? 0)
        : Object.values(gastosPorMesSucursal[local] ?? {}).reduce((s, v) => s + v, 0);
      return { totalVentas, totalGastos };
    };

    return { dataA: getData(localA), dataB: getData(localB) };
  }, [ccData, vData, compOn, compareType, localA, localB, mesFiltro, modoFiltro, modoGastos]);

  // ── Datos del gráfico por sucursal seleccionada (multi-compare) ──────────
  const sucursalSeriesConfig = useMemo(() => {
    return selectedSucursales.map(nombre => ({
      nombre,
      color: getSucursalColor(nombre),
    }));
  }, [selectedSucursales]);

  const sucursalChartData = useMemo(() => {
    if (!selectedSucursales.length || !ccData?.ok) return null;
    const { porLocalMes, mesesDisponibles } = ccData;
    return mesesDisponibles.map((key) => {
      const mes = parseInt(key.split('-')[1], 10);
      const row: Record<string, any> = { dia: MESES_SHORT[mes] + ' ' + key.split('-')[0] };
      for (const suc of selectedSucursales) {
        // Producción no sale de Cierre de Caja (viene de ConectOca/Supabase),
        // así que no tiene fila en porLocalMes: se lee de su propia serie.
        row[suc] = suc === 'Producción'
          ? (produccionPorMes[key] ?? 0)
          : (porLocalMes[suc]?.[key]?.ventas ?? 0);
      }
      return row;
    });
  }, [ccData, selectedSucursales, produccionPorMes]);

  // Series históricas de Producción por mes — se traen una sola vez que haya
  // meses disponibles (no solo cuando se elige "comparar por sucursal"),
  // porque el gráfico "Ventas vs Gastos — Por Mes" las necesita siempre.
  //
  // El ref guarda el rango ya resuelto y evita reintentos infinitos si la API
  // responde ok con un array vacío (Supabase sin configurar, o un error
  // transitorio en la paginación de fetchVentasSupabase) — sin él, guardar {}
  // dispara el efecto de nuevo.
  //
  // Ojo con el orden: React corre el cleanup del efecto viejo ANTES del nuevo.
  // Si el ref se marcara al lanzar el fetch, un cambio de mes que pise la
  // respuesta en vuelo la descartaría (cancelled) y el guard impediría
  // reintentar, dejando produccionPorMes en {} por el resto de la sesión (el
  // tooltip del gráfico perdía la venta externa de Producción). Por eso el ref
  // se marca recién cuando la respuesta se aplicó, y el cleanup lo libera si
  // todavía estaba en vuelo.
  const produccionHistoricoRangoRef = useRef<string | null>(null);
  useEffect(() => {
    if (!ccData?.mesesDisponibles?.length) return;

    const meses = [...ccData.mesesDisponibles].sort();
    const rango = `${meses[0]}..${meses[meses.length - 1]}`;
    if (produccionHistoricoRangoRef.current === rango) return;
    // Marca de "en vuelo para este rango": evita lanzar dos fetches iguales.
    produccionHistoricoRangoRef.current = rango;
    let resuelto = false;

    const params = new URLSearchParams({
      local: 'todos',
      mesDesde: meses[0],
      mesHasta: meses[meses.length - 1],
    });

    let cancelled = false;
    fetch(`/api/produccion-data?${params}`)
      .then(r => r.json())
      .then(d => {
        if (cancelled) return;
        // Tanto el ok vacío como el error dejan el rango marcado: no hay
        // reintento automático, igual que antes.
        resuelto = true;
        if (!d?.ok) return;
        // ventasExternasPorMes, NO ventasPorMes: esta última es el volumen
        // producido (incluye la venta intercompañía) y solo sirve adentro de
        // la página de Producción.
        const ventas: Record<string, number> = {};
        for (const item of d.ventasExternasPorMes ?? []) ventas[item.key] = item.ventas ?? 0;
        setProduccionPorMes(ventas);
      })
      .catch(() => { if (!cancelled) resuelto = true; });

    return () => {
      cancelled = true;
      // Se canceló en vuelo: liberar el rango para que el próximo run reintente.
      if (!resuelto && produccionHistoricoRangoRef.current === rango) {
        produccionHistoricoRangoRef.current = null;
      }
    };
  }, [ccData]);

  // ── Sucursales para el filtro del Header ─────────────────────────────────
  const sucursalesDisponibles = useMemo(() => {
    if (!ccData?.porLocal) return [];
    return sortSucursales(Object.keys(ccData.porLocal));
  }, [ccData]);

  const periodoLabel = modoFiltro === 'dia' && (fechaDesde || fechaHasta)
    ? `${fechaDesde || '…'} → ${fechaHasta || '…'}`
    : mesFiltro ? mesLabel(mesFiltro) : 'Acumulado';

  // Deltas vs comparación
  const ventasDelta = (compOn && computedComp && activeData && computedComp.totalVentas > 0)
    ? ((activeData.totalVentas - computedComp.totalVentas) / computedComp.totalVentas) * 100 : null;
  const gastosDelta = (compOn && computedComp && activeData && computedComp.totalGastos > 0)
    ? ((activeData.totalGastos - computedComp.totalGastos) / computedComp.totalGastos) * 100 : null;
  const compLabel = mesComp ? `vs ${mesLabel(mesComp)}` : '';

  return (
    <div className="flex flex-col flex-1">
      <Header
        filters={filters}
        onFiltersChange={setFilters}
      />

      <main className="flex-1 px-4 lg:px-6 py-4 lg:py-5 space-y-4 lg:space-y-5 pb-6">

        {/* ── Filtros ─────────────────────────────────────────────────────── */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Selector de mes */}
          {modoFiltro === 'mes' && (
            <PeriodSelect
              label="Período"
              value={mesFiltro}
              options={mesesDisponiblesCombinados.map(key => ({ label: mesLabel(key), value: key }))}
              onChange={v => { setMesFiltro(v); setModoFiltro('mes'); }}
              allLabel="Todos los meses"
              variant="soft"
            />
          )}

          {/* Botón rango de días */}
          <div className="relative" ref={dateRef}>
            <button
              onClick={() => setDateOpen(o => !o)}
              className={clsx(
                'flex items-center gap-1.5 border rounded-lg px-3.5 py-2 text-[12px] font-medium transition-all',
                modoFiltro === 'dia'
                  ? 'bg-blue-50 dark:bg-blue-950 border-transparent text-blue-600 dark:text-blue-400'
                  : 'bg-white border-gray-200 text-gray-600 hover:border-blue-400 hover:text-blue-600',
              )}
            >
              <Calendar className="w-3.5 h-3.5 opacity-80" />
              <span className="font-semibold text-[11px]">
                {modoFiltro === 'dia' && (fechaDesde || fechaHasta)
                  ? `${fechaDesde || '…'} → ${fechaHasta || '…'}`
                  : 'Rango días'}
              </span>
              <ChevronDown className="w-3 h-3 opacity-70" />
            </button>
            {dateOpen && (
              <div className="absolute left-0 top-full mt-1.5 bg-white border border-gray-200 rounded-xl z-50 p-4 w-[300px]"
                style={{ boxShadow: 'var(--card-shadow), 0 8px 24px -8px rgba(0,0,0,0.18)' }}>
                <DateRangeCalendar
                  desde={fechaDesde}
                  hasta={fechaHasta}
                  onRangeChange={(d, h) => {
                    setFechaDesde(d);
                    setFechaHasta(h);
                    setModoFiltro('dia');
                    setMesFiltro('');
                  }}
                />
                {modoFiltro === 'dia' && (
                  <button onClick={() => { setFechaDesde(''); setFechaHasta(''); setModoFiltro('mes'); setDateOpen(false); }}
                    className="mt-3 text-[11px] text-red-400 hover:text-red-600 font-semibold flex items-center gap-1">
                    <X className="w-3 h-3" /> Limpiar y volver a mes
                  </button>
                )}
                <button onClick={() => setDateOpen(false)}
                  className="mt-3 w-full text-[11px] font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg py-1.5 transition-colors">
                  Aplicar
                </button>
              </div>
            )}
          </div>

          <SucursalFilter
            sucursales={sucursalesDisponibles}
            selected={filters.sucursales}
            onChange={sucursales => setFilters(f => ({ ...f, sucursales }))}
            disabled={isLocalRole}
          />

          {/* Separador */}
          <span className="border-l border-gray-200 h-4 mx-1" />

          {/* Toggle comparación */}
          <button
            onClick={() => {
              const next = !compOn;
              setCompOn(next);
              if (next) {
                const meses = mesesDisponiblesCombinados;
                const idx = mesFiltro ? meses.indexOf(mesFiltro) : meses.length - 1;
                if (!mesComp) setMesComp(idx > 0 ? meses[idx - 1] : meses[0] ?? '');
                const sucs = Object.keys(ccData?.porLocal ?? {});
                if (!localA && sucs.length >= 1) setLocalA(sucs[0]);
                if (!localB && sucs.length >= 2) setLocalB(sucs[1]);
              }
            }}
            className={clsx(
              'flex items-center gap-1.5 border rounded-lg px-3.5 py-2 text-[12px] font-medium transition-all',
              compOn
                ? 'bg-purple-50 dark:bg-purple-950 border-transparent text-purple-600 dark:text-purple-400'
                : 'bg-white border-gray-200 text-gray-600 hover:border-purple-400 hover:text-purple-600',
            )}
          >
            <GitCompare className="w-3.5 h-3.5 opacity-80" />
            <span className="font-semibold text-[11px]">Comparar</span>
          </button>

          {/* Tipo de comparación + selectores */}
          {compOn && (
            <>
              {/* Toggle Meses / Locales */}
              <div className="flex items-center rounded-lg overflow-hidden border border-gray-200">
                {(['mes', 'local'] as const).map(t => (
                  <button key={t} onClick={() => setCompareType(t)}
                    className={clsx(
                      'px-3 py-2 text-[11px] font-semibold transition-all',
                      compareType === t
                        ? 'bg-purple-50 dark:bg-purple-950 text-purple-600 dark:text-purple-400'
                        : 'bg-white text-gray-500 hover:bg-gray-50',
                    )}>
                    {t === 'mes' ? 'Meses' : 'Locales'}
                  </button>
                ))}
              </div>

              {compareType === 'mes' ? (
                <PeriodSelect
                  label="vs"
                  value={mesComp}
                  options={mesesDisponiblesCombinados.map(key => ({ label: mesLabel(key), value: key }))}
                  onChange={setMesComp}
                  allLabel="Seleccionar mes"
                  variant="soft"
                />
              ) : (
                <>
                  <select value={localA} onChange={e => setLocalA(e.target.value)}
                    className="border border-transparent bg-blue-50 dark:bg-blue-950 rounded-lg px-3 py-2 text-[12px] font-medium text-blue-600 dark:text-blue-400 outline-none">
                    {sucursalesDisponibles.map(s => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                  <span className="text-gray-400 text-[11px] font-bold">vs</span>
                  <select value={localB} onChange={e => setLocalB(e.target.value)}
                    className="border border-transparent bg-pink-50 dark:bg-pink-950 rounded-lg px-3 py-2 text-[12px] font-medium text-pink-600 dark:text-pink-400 outline-none">
                    {sucursalesDisponibles.map(s => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </>
              )}
            </>
          )}

          {/* Toggle Total / Hasta hoy — sólo tiene sentido en modo mes y sobre
              el mes en curso. Esta condición debe quedar idéntica a la de
              `modoEfectivo` dentro de los useMemo de arriba. */}
          {modoFiltro === 'mes' && esMesActualChile(mesFiltro) && (
            <button
              onClick={() => setModoGastos(m => m === 'total' ? 'hastaHoy' : 'total')}
              className={clsx(
                'flex items-center gap-1 border rounded-lg px-3 py-2 text-[11px] font-semibold transition-all',
                modoGastos === 'total'
                  ? 'bg-emerald-50 dark:bg-emerald-950 border-transparent text-emerald-600 dark:text-emerald-400'
                  : 'bg-white border-gray-200 text-gray-600 hover:border-emerald-400 hover:text-emerald-600',
              )}
            >
              {modoGastos === 'total' ? 'Total' : 'Hasta hoy'}
            </button>
          )}
        </div>

        {/* ── Panel de Comparación ────────────────────────────────────────── */}
        {compOn && (compareType === 'mes' ? !!computedComp : !!computedCompLocal) && (
          <ComparisonPanel
            labelA={
              compareType === 'mes'
                ? periodoLabel
                : (localA || '—')
            }
            labelB={
              compareType === 'mes'
                ? (mesComp ? mesLabel(mesComp) : '—')
                : (localB || '—')
            }
            colorA="#3B82F6"
            colorB="#8B5CF6"
            loading={loading}
            metrics={[
              {
                label: 'Ventas',
                valueA: compareType === 'mes'
                  ? (activeData?.totalVentas ?? 0)
                  : (computedCompLocal?.dataA.totalVentas ?? 0),
                valueB: compareType === 'mes'
                  ? (computedComp?.totalVentas ?? 0)
                  : (computedCompLocal?.dataB.totalVentas ?? 0),
                format: formatCLPInt,
                higherIsBetter: true,
              },
              {
                label: 'Gastos',
                valueA: compareType === 'mes'
                  ? (activeData?.totalGastos ?? 0)
                  : (computedCompLocal?.dataA.totalGastos ?? 0),
                valueB: compareType === 'mes'
                  ? (computedComp?.totalGastos ?? 0)
                  : (computedCompLocal?.dataB.totalGastos ?? 0),
                format: formatCLPInt,
                higherIsBetter: false,
              },
              {
                label: 'Margen %',
                valueA: (() => {
                  const v = compareType === 'mes' ? (activeData?.totalVentas ?? 0) : (computedCompLocal?.dataA.totalVentas ?? 0);
                  const g = compareType === 'mes' ? (activeData?.totalGastos ?? 0) : (computedCompLocal?.dataA.totalGastos ?? 0);
                  return v > 0 ? parseFloat(((v - g) / v * 100).toFixed(1)) : null;
                })(),
                valueB: (() => {
                  const v = compareType === 'mes' ? (computedComp?.totalVentas ?? 0) : (computedCompLocal?.dataB.totalVentas ?? 0);
                  const g = compareType === 'mes' ? (computedComp?.totalGastos ?? 0) : (computedCompLocal?.dataB.totalGastos ?? 0);
                  return v > 0 ? parseFloat(((v - g) / v * 100).toFixed(1)) : null;
                })(),
                format: (v) => v.toFixed(1) + '%',
                higherIsBetter: true,
              },
            ]}
          />
        )}

        {/* ── KPI Cards (2 cols mobile, 4 cols desktop) ───────────────────── */}
        <div>
        <TopProgressBar active={loading} />
        {loading ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-4">
            {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-28" />)}
          </div>
        ) : activeData && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-4">
            <KPICard
              label="Ventas Totales"
              value={formatCLPInt(activeData.totalVentas)}
              sub={ventasDelta !== null
                ? `${ventasDelta >= 0 ? '+' : ''}${ventasDelta.toFixed(1)}% ${compLabel}`
                : periodoLabel}
              delta={ventasDelta !== null ? String(ventasDelta) : undefined}
              deltaPositive={ventasDelta !== null && ventasDelta >= 0}
              icon={<Store size={16} />}
              accent="blue"
            />
            <KPICard
              label="Gastos Totales"
              value={formatCLPInt(activeData.totalGastos)}
              sub={gastosDelta !== null
                ? `${gastosDelta >= 0 ? '+' : ''}${gastosDelta.toFixed(1)}% ${compLabel}`
                : periodoLabel}
              delta={gastosDelta !== null ? String(gastosDelta) : undefined}
              deltaPositive={gastosDelta !== null && gastosDelta < 0}
              icon={<Receipt size={16} />}
              accent="red"
            />
            <KPICard
              label="Margen Neto"
              value={activeData.margen !== null ? activeData.margen.toFixed(1) + '%' : '—'}
              sub="Ventas - Gastos"
              delta={activeData.margen !== null ? activeData.margen.toFixed(1) + '%' : undefined}
              deltaPositive={activeData.margen !== null && activeData.margen > 0}
              icon={<TrendingUp size={16} />}
              accent={activeData.margen !== null && activeData.margen > 0 ? 'green' : 'red'}
            />
            <KPICard
              label="Top Sucursal"
              value={activeData.topSucursal?.nombre ?? '—'}
              sub={activeData.topSucursal ? formatCLPInt(activeData.topSucursal.valor) : ''}
              icon={<Building2 size={16} />}
              accent="blue"
            />
          </div>
        )}
        </div>

        {/* ── Gráfico principal + distribución (1 col mobile, 3 cols desktop) */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-5">
          <div className="lg:col-span-2">
            <DailyPerformanceChart
              data={sucursalChartData ?? (activeData?.realChartData ?? [])}
              chartType={filters.vista === 'granular' ? 'line' : 'bar'}
              onChartTypeChange={(t) => setFilters(f => ({ ...f, vista: t === 'line' ? 'granular' : 'overview' }))}
              loading={loading}
              accentColor={filters.sucursales.length === 1 ? getSucursalConfig(filters.sucursales[0]).color : '#2563EB'}
              sucursalSeries={sucursalSeriesConfig}
            />
          </div>
          <div className="lg:col-span-1">
            <DistributionTreemap
              data={activeData?.distribucion ?? []}
              onSucursalToggle={(nombre) =>
                setSelectedSucursales(prev =>
                  prev.includes(nombre) ? prev.filter(s => s !== nombre) : [...prev, nombre]
                )
              }
              onClearSelection={() => setSelectedSucursales([])}
              activeSucursales={selectedSucursales}
              loading={loading}
            />
          </div>
        </div>

        {/* ── Resumen sucursales + medio de pago ──────────────────────────── */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-5">
          <div className="lg:col-span-2">
            <ResumenSucursales
              distribucion={activeData?.distribucion ?? []}
              gastosPorSucursal={activeData?.gastosPorSucursal ?? {}}
              totalVentas={activeData?.totalVentas ?? 0}
              loading={loading}
              ventasReferenciales={{ Distribuidora: produccionSummary?.ventasDistribuidora ?? 0 }}
            />
          </div>
          <div className="lg:col-span-1">
            <PaymentBreakdown
              medioPago={activeData?.medioPago ?? { efectivo: 0, tarjeta: 0, transf: 0 }}
              loading={loading}
            />
          </div>
        </div>

      </main>
    </div>
  );
}
