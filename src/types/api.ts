/**
 * api.ts
 * Tipos compartidos para las respuestas de los endpoints /api/*.
 * Importar desde aquí en lugar de redefinir en cada página.
 */

// ── Cierre de Caja (/api/cierre-caja) ────────────────────────────────────────

export interface CierreCajaKPI {
  totalVentas: number;
  totalEfectivo: number;
  totalTarjeta: number;
  totalTransf: number;
  totalCierres: number;
}

export interface CierreCajaChartPoint {
  fecha: string;
  ventas: number;
  efectivo: number;
  tarjeta: number;
  transf: number;
}

export interface LocalSlice {
  ventas: number;
  efectivo: number;
  tarjeta: number;
  transf: number;
  cierres: number;
}

export interface MedioPago {
  efectivo: number;
  tarjeta: number;
  transf: number;
}

export interface CierreCajaResponse {
  ok: boolean;
  ventasEnTransicion?: 'error';
  kpi: CierreCajaKPI | null;
  chartData: CierreCajaChartPoint[];
  porLocal: Record<string, LocalSlice>;
  porLocalMes: Record<string, Record<string, Omit<LocalSlice, 'cierres'>>>;
  mesesDisponibles: string[];
  medioPago: MedioPago;
  registrosDiarios: {
    fecha: string;
    local: string;
    ventas: number;
    efectivo: number;
    tarjeta: number;
    transf: number;
  }[];
}

// ── Ventas / Gastos (/api/ventas) ─────────────────────────────────────────────

// Sin ingresos ni margen: /api/ventas solo lee la pestaña "Facturas". Las
// ventas vienen de los cierres de caja y el margen se calcula donde se las
// tiene (tablero, Ventas e Informes).
export interface VentasKPI {
  totalGastos: number;
  totalTransacciones: number;
}

export interface VentasChartPoint {
  fecha: string;
  ventas: number;
  gastos: number;
}

export type GastosEnTransicion = 'prueba' | 'activo' | 'error';
export type OrigenGasto = 'sheets' | 'supabase' | 'traspaso';

export interface SucursalSlice {
  ventas: number;
  gastos: number;
  transacciones: number;
}

export interface VentasResponse {
  ok: boolean;
  kpi: VentasKPI | null;
  chartData: VentasChartPoint[];
  gastosPorMes: Record<string, number>;
  gastosPorMesSucursal: Record<string, Record<string, number>>;
  porSucursal: Record<string, SucursalSlice>;
  topProveedores: { nombre: string; monto: number }[];
  porMedioPago: Record<string, number>;
  registrosDiariosGastos: { fecha: string; sucursal: string; monto: number; origenDatos?: OrigenGasto }[];
  gastosEnTransicion?: GastosEnTransicion;
  /**
   * Variante "fin de mes" de los agregados de gastos: las mismas cifras pero
   * sin recortar en el día de hoy (incluye facturas con vencimiento futuro).
   * Opcional: una respuesta cacheada vieja puede no traerla.
   */
  finDeMes?: Omit<VentasResponse, 'ok' | 'registrosDiariosGastos' | 'finDeMes'>;
}

// ── Merma (/api/merma-data) ───────────────────────────────────────────────────

export interface MermaKPI {
  totalMerma: number;
  totalRegistros: number;
  tipoMasFrecuente: string;
  montoMayor: number;
}

export interface MermaTipo {
  nombre: string;
  monto: number;
  porcentaje: number;
  color: string;
}

export interface MermaRegistro {
  /** "<local>-<fila>" — el índice de fila solo es único dentro de cada planilla. */
  id: string;
  producto: string;
  tipo: string;
  monto: number;
  fecha: string;
  local: string;
}

export interface MermaResponse {
  ok: boolean;
  kpi: MermaKPI | null;
  chartData: { fecha: string; monto: number }[];
  porTipo: MermaTipo[];
  /**
   * Serie diaria SIN el filtro de período aplicado (sólo respeta el filtro de
   * local) — así el cliente puede comparar el rango elegido contra el anterior
   * sin pedir el endpoint una segunda vez.
   */
  porDia: { fecha: string; monto: number }[];
  /** Todos los registros del período, ordenados por fecha descendente. */
  registros: MermaRegistro[];
  /** @deprecated Alias de `registros` — hoy trae el período completo, no 20. */
  ultimosRegistros: MermaRegistro[];
  /**
   * Filas con monto pero sin fecha utilizable: no se pueden imputar a ningún
   * mes, así que no entran en ninguna vista. Van completas, sin filtrar por
   * período — justamente no se pueden ubicar en el tiempo.
   */
  sinFecha: {
    local: string;
    fila: number;
    producto: string;
    tipo: string;
    monto: number;
    valorCelda: string;
  }[];
  locales: string[];
  filtros: { local: string; periodo: string };
}

// ── Analytics (/api/analytics/insights) ──────────────────────────────────────

export type InsightType = 'trend' | 'ranking' | 'anomaly' | 'comparison' | 'info';
export type InsightSeverity = 'positive' | 'negative' | 'neutral' | 'warning';
export type InsightMetric = 'ventas' | 'gastos' | 'merma' | 'utilidad' | 'ordenes';

export interface Insight {
  id: string;
  type: InsightType;
  severity: InsightSeverity;
  metric: InsightMetric;
  period: string;
  local?: string;
  value?: number;
  delta?: number;
  conclusion: string;
  generatedAt: string;
}

export interface InsightsResponse {
  ok: boolean;
  insights: Insight[];
  period: string;
}
