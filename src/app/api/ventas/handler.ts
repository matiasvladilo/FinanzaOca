/**
 * GET /api/ventas
 * Lee "Facturas" (gastos/ingresos) de los 4 locales en paralelo y combina.
 *
 * Fecha formal: FECHA EMITIDA (o "Fecha emitida") es la única fuente de verdad.
 * Si el sheet no tiene esa columna, se usa "Fecha" / "FECHA" como fallback.
 * Filas sin fecha válida se descartan.
 */

import { NextRequest, NextResponse } from 'next/server';
import { readSheet, getLocalesConfig } from '@/lib/google-sheets';
import { parseMonto, parseFecha, getMesLabel, findHeader, normalizeProveedorName } from '@/lib/data/parsers';
import { withCacheSWR } from '@/lib/data/cache';
import { requireAuth } from '@/lib/auth-api';
import { hoyISOChile } from '@/lib/date-utils';
import { cutoverFor, mergeAnalysisExpenses, parseExpenseCutovers, type ExpenseCutovers } from '@/lib/gestion-locales/analysis-merge';
import { isIsolatedAnalysisPreview, previewExpenseSheets, usesAnalysisFixtures } from '@/lib/gestion-locales/analysis-preview';
import { loadAnalysisRows } from '@/lib/gestion-locales/analysis-store';
import { getRecordsActor, normalizeBranch } from '@/lib/gestion-locales/authorization';
import { recordsReply } from '@/lib/gestion-locales/records-api';
import { SESSION_COOKIE } from '@/lib/session-cookies';
import type { OrigenGasto } from '@/types/api';

// v15: gastosPorMes vuelve a incluir los vencimientos del año siguiente.
const CACHE_KEY = 'ventas-v15';

/**
 * Factura que quedó fuera de los totales porque su fecha de vencimiento
 * (columna "FECHA EMITIDA") está vacía o mal cargada. Se reporta a la UI con el
 * número de fila para poder corregirla en la planilla.
 */
export interface FacturaSinFecha {
  sucursal: string;
  fila: number;         // número de fila real en la planilla
  proveedor: string;
  monto: number;
  fechaRecepcion: string;   // columna "Fecha", tal como está en la celda
  valorCelda: string;       // lo que hay en la celda de vencimiento (puede ser "", " ", "n"…)
}

export interface RegistroFactura {
  id: number | string; sucursal: string; tipo: string; subtipo: string;
  proveedor: string; medioPago: string; monto: number;
  fecha: string; mes: number; anio: number;
  origenDatos?: OrigenGasto;
}

async function fetchLocalVentas(nombre: string, sheetId: string, tab: string) {
  const rows = await readSheet(sheetId, `${tab}!A1:Z5000`);
  return parseLocalVentas(nombre, rows);
}

function parseLocalVentas(nombre: string, rows: string[][]) {
  if (rows.length < 2) return { registros: [], sinFecha: [] };

  const [headers, ...dataRows] = rows;

  // FECHA EMITIDA es la fecha formal para TODOS los locales.
  // Se buscan todas las variantes posibles de nombre de columna.
  const idxFechaEmitida = findHeader(
    headers,
    'FECHA EMITIDA', 'Fecha emitida', 'Fecha Emitida', 'fecha emitida',
    'FECHA_EMITIDA', 'FechaEmitida', 'Fecha de emisión', 'Fecha de Emisión',
    'FECHA DE EMISION', 'Fecha Emision', 'Emision', 'Emisión',
  );
  // Fallback solo para sheets que genuinamente no tienen columna de fecha emitida
  const idxFechaFallback = findHeader(headers, 'Fecha', 'FECHA', 'fecha');

  // Log para verificar qué columna se usa en cada local
  const fechaColName = idxFechaEmitida >= 0 ? headers[idxFechaEmitida] : (idxFechaFallback >= 0 ? headers[idxFechaFallback] : 'NO ENCONTRADA');
  console.log(`[ventas] ${nombre} → fecha formal: "${fechaColName}" (col ${idxFechaEmitida >= 0 ? idxFechaEmitida : idxFechaFallback})`);

  const idx = {
    tipo:      findHeader(headers, 'Tipo (Ingreso/Gasto)'),
    subtipo:   findHeader(headers, 'Subtipo Doc'),
    proveedor: findHeader(headers, 'Proveedor/Cliente', 'Proveedores', 'Proveedor', 'proveedor'),
    medioPago: findHeader(headers, 'Medio de Pago'),
    monto:     findHeader(headers, 'Total Factura', 'Monto', 'Columna 8', 'Total'),
  };

  const registros: RegistroFactura[] = [];
  const sinFecha: FacturaSinFecha[] = [];

  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    if (!row[idx.monto]) continue;

    let fecha;
    if (idxFechaEmitida >= 0) {
      // El sheet tiene columna FECHA EMITIDA — usarla estrictamente, sin fallback
      fecha = parseFecha(row[idxFechaEmitida] ?? '');
    } else {
      // El sheet no tiene columna FECHA EMITIDA — usar "Fecha" como única alternativa
      fecha = idxFechaFallback >= 0 ? parseFecha(row[idxFechaFallback] ?? '') : { anio: 0, mes: 0, dia: 0, iso: '', date: null };
    }

    // Sin fecha válida no se puede imputar a ningún mes. En vez de perderla en
    // silencio se reporta con su número de fila para corregirla en la planilla.
    // dataRows[0] es la fila 2 de la planilla (la 1 son los encabezados).
    if (fecha.anio < 2020) {
      const monto = parseMonto(row[idx.monto] ?? '');
      // Sin monto no hay plata sin contabilizar: es una fila con basura en la
      // celda del total. Reportarla sería ruido para quien corrige la planilla.
      if (monto > 0) {
        sinFecha.push({
          sucursal:       nombre,
          fila:           i + 2,
          proveedor:      row[idx.proveedor] ?? '',
          monto,
          fechaRecepcion: (idxFechaFallback >= 0 ? row[idxFechaFallback] : '') ?? '',
          valorCelda:     (idxFechaEmitida >= 0 ? row[idxFechaEmitida] : '') ?? '',
        });
      }
      continue;
    }

    registros.push({
      id:        i + 1,
      sucursal:  nombre,
      tipo:      (row[idx.tipo] ?? 'GASTO').toUpperCase(),
      subtipo:   row[idx.subtipo]   ?? '',
      proveedor: row[idx.proveedor] ?? '',
      medioPago: row[idx.medioPago] ?? '',
      monto:     parseMonto(row[idx.monto] ?? ''),
      fecha:     fecha.iso,   // ISO basado en FECHA EMITIDA
      mes:       fecha.mes,
      anio:      fecha.anio,
    });
  }

  return { registros, sinFecha };
}

export interface GastosAgregados {
  kpi: { totalGastos: number; totalTransacciones: number };
  chartData: { fecha: string; ventas: number; gastos: number }[];
  gastosPorMes: Record<string, number>;
  gastosPorMesSucursal: Record<string, Record<string, number>>;
  porSucursal: Record<string, { ventas: number; gastos: number; transacciones: number }>;
  topProveedores: { nombre: string; monto: number }[];
  porMedioPago: Record<string, number>;
}

/**
 * Último año que se acepta como fecha real de una factura. Una factura cargada
 * en diciembre puede vencer en enero del año siguiente — ese es el plazo normal
 * del negocio (30-60 días), no un error de carga. Más allá de eso es un typeo
 * en la planilla (un "2099" tipeado de más) y se descarta para que no ensucie
 * la lista de meses del selector de período.
 */
function anioTopeValido(anioActual: number): number {
  return anioActual + 1;
}

/**
 * Agrega un array de facturas (ya filtrado por quien llama — "hasta hoy" o
 * "mes completo") en el mismo shape que espera el resto de la app. Se llama
 * dos veces desde `fetchVentasRaw`, una por cada variante, para poder
 * ofrecer el toggle "Total / Hasta hoy" sin duplicar esta lógica.
 */
export function agregarGastos(
  gastos: RegistroFactura[],
  anioActual: number,
): GastosAgregados {
  // El conteo se deriva del mismo array que se suma. Antes llegaba por
  // parámetro y los dos llamadores pasaban el total sin recortar, así que la
  // vista "hasta hoy" contaba facturas de vencimiento futuro que no sumaba:
  // la tarjeta mostraba más transacciones de las que había detrás del monto.
  // Los ajustes de traspaso quedan fuera porque no son facturas, aunque sí
  // mueven plata y por eso siguen entrando en el total.
  const totalTransacciones = gastos.filter((r) => r.origenDatos !== 'traspaso').length;
  // Toda factura es un gasto, venga de la planilla o del módulo: el lado que
  // se parecería a un ingreso se representa con los traspasos financieros, no
  // con una factura de tipo INGRESO. Por eso el total no filtra por tipo ni
  // por origen — eximir una de las dos fuentes haría que el mismo hecho
  // sumara distinto según de qué lado del corte cayera.
  //
  // Esta ruta solo lee la pestaña "Facturas", así que no conoce los ingresos:
  // las ventas salen de los cierres de caja (/api/cierre-caja) y, para
  // Producción, de ConectOca. El margen se calcula con esas ventas en quien
  // las tiene — el tablero, Ventas e Informes —, no acá.
  const totalGastos   = gastos.reduce((s, r) => s + r.monto, 0);

  const anioTope = anioTopeValido(anioActual);
  const porMes: Record<string, { mes: number; anio: number; ventas: number; gastos: number }> = {};
  for (const r of gastos) {
    if (r.anio > anioTope) continue;
    const key = `${r.anio}-${String(r.mes).padStart(2, '0')}`;
    if (!porMes[key]) porMes[key] = { mes: r.mes, anio: r.anio, ventas: 0, gastos: 0 };
    porMes[key].gastos += r.monto;
  }
  const chartData = Object.entries(porMes)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, v]) => ({ fecha: getMesLabel(v.mes, v.anio), ventas: v.ventas, gastos: v.gastos }));
  const gastosPorMes: Record<string, number> = {};
  for (const [key, v] of Object.entries(porMes)) gastosPorMes[key] = v.gastos;

  const porSucursal: Record<string, { ventas: number; gastos: number; transacciones: number }> = {};
  for (const r of gastos) {
    if (!porSucursal[r.sucursal]) porSucursal[r.sucursal] = { ventas: 0, gastos: 0, transacciones: 0 };
    porSucursal[r.sucursal].gastos += r.monto;
    if (r.origenDatos !== 'traspaso') porSucursal[r.sucursal].transacciones++;
  }

  const gastosPorMesSucursal: Record<string, Record<string, number>> = {};
  for (const r of gastos) {
    if (r.anio > anioTope) continue;
    const key = `${r.anio}-${String(r.mes).padStart(2, '0')}`;
    if (!gastosPorMesSucursal[r.sucursal]) gastosPorMesSucursal[r.sucursal] = {};
    gastosPorMesSucursal[r.sucursal][key] = (gastosPorMesSucursal[r.sucursal][key] ?? 0) + r.monto;
  }

  const porProveedor: Record<string, number> = Object.create(null);
  const proveedorNombre: Record<string, string> = Object.create(null);
  for (const r of gastos) {
    if (r.origenDatos === 'traspaso') continue;
    const canonico = normalizeProveedorName(r.proveedor);
    const key = canonico.toLowerCase();
    if (!proveedorNombre[key]) proveedorNombre[key] = canonico;
    porProveedor[key] = (porProveedor[key] ?? 0) + r.monto;
  }
  const topProveedores = Object.entries(porProveedor)
    .sort(([, a], [, b]) => b - a).slice(0, 5)
    .map(([key, monto]) => ({ nombre: proveedorNombre[key], monto }));

  const porMedioPago: Record<string, number> = Object.create(null);
  for (const r of gastos) {
    if (r.origenDatos === 'traspaso') continue;
    porMedioPago[r.medioPago] = (porMedioPago[r.medioPago] ?? 0) + r.monto;
  }

  return {
    kpi: {
      totalGastos,
      totalTransacciones,
    },
    chartData,
    gastosPorMes,
    gastosPorMesSucursal,
    porSucursal,
    topProveedores,
    porMedioPago,
  };
}

export async function fetchVentasData() {
  return withCacheSWR(CACHE_KEY, fetchVentasRaw);
}

async function fetchVentasRaw() {
  const { registros, sinFecha } = await readSheetExpenses();
  return buildVentasData(registros, sinFecha);
}

async function readSheetExpenses() {
  const locales = getLocalesConfig();

  const results = await Promise.allSettled(
    locales.map(l => fetchLocalVentas(l.nombre, l.id, l.tabs.facturas))
  );

  // Si algún local falló, tirar error en vez de seguir con lo parcial — ver
  // el comentario largo en cierre-caja/route.ts, mismo motivo acá: sin esto,
  // un hipo transitorio de la API de Sheets queda cacheado por withCacheSWR
  // como si fuera un resultado válido, hasta por 30 minutos.
  const fallidos = results
    .map((r, i) => (r.status === 'rejected' ? locales[i].nombre : null))
    .filter((n): n is string => n !== null);
  if (fallidos.length > 0) {
    throw new Error(`[ventas] Falló la lectura de: ${fallidos.join(', ')}`);
  }

  const fulfilled = results as PromiseFulfilledResult<Awaited<ReturnType<typeof fetchLocalVentas>>>[];
  const registros = fulfilled.flatMap(r => r.value.registros);
  const facturasSinFecha = fulfilled
    .flatMap(r => r.value.sinFecha)
    .sort((a, b) => a.sucursal.localeCompare(b.sucursal) || a.fila - b.fila);
  if (facturasSinFecha.length) {
    const total = facturasSinFecha.reduce((s, f) => s + f.monto, 0);
    console.warn(`[ventas] ${facturasSinFecha.length} facturas sin fecha de vencimiento válida (${total}) — excluidas de los totales`);
  }

  return { registros, sinFecha: facturasSinFecha };
}

function buildVentasData(registros: RegistroFactura[], facturasSinFecha: FacturaSinFecha[]) {
  if (registros.length === 0) return null;

  const HOY_ISO = hoyISOChile();
  const ANIO_ACTUAL = new Date().getFullYear();

  // `gastosCrudo`: TODAS las filas, sin filtrar — la usa registrosDiariosGastos
  // (informes/asistente cortan por su propio rango de fechas explícito) y
  // ahora también la variante "mes completo" del toggle.
  //
  // `gastosHastaHoy`: excluye facturas con FECHA EMITIDA futura — proveedores
  // como el arriendo o servicios ya quedan cargados en la planilla con su
  // fecha de vencimiento del mes completo desde el día 1, aunque falten
  // semanas para que "pasen". Sin este corte, el mes en curso suma sus
  // gastos completos contra sólo los días de venta que ya ocurrieron (la
  // caja no tiene "ventas futuras"), e infla el Factor Índice / Margen Neto
  // de forma irreal (ej. 376% en vez de ~97% el día 4 de un mes de 30). Es
  // el comportamiento default de siempre — sigue siendo lo que exponen los
  // campos planos de la respuesta.
  const gastosCrudo    = registros;
  const gastosHastaHoy = registros.filter(r => r.fecha <= HOY_ISO);

  const originalRecords = registros.filter((r) => r.origenDatos !== 'traspaso');
  const hastaHoy = agregarGastos(gastosHastaHoy, ANIO_ACTUAL);
  // OJO con la forma de `finDeMes`: se agrega sobre TODAS las facturas
  // cargadas, sin ningún recorte temporal. Sus campos agregados de todo el
  // período (`kpi`, `porSucursal`, `topProveedores`, `porMedioPago`) incluyen
  // facturas de meses futuros — NO son "este mes, completo". Sólo los campos
  // indexados por mes (`gastosPorMes`, `gastosPorMesSucursal`, `chartData`)
  // son seguros de leer per-month; los agregados de arriba únicamente tienen
  // sentido cuando no hay mes seleccionado (donde el front fuerza 'hastaHoy').
  const finDeMes = agregarGastos(gastosCrudo, ANIO_ACTUAL);

  const registrosDiariosGastos = gastosCrudo
    .filter(r => r.fecha)
    .map(r => ({
      fecha: r.fecha,
      mesKey: `${r.anio}-${String(r.mes).padStart(2, '0')}`,
      sucursal: r.sucursal,
      monto: r.monto,
      // Mismo criterio que `topProveedores` más arriba: unifica las variantes
      // tipeadas a mano de un mismo proveedor (ver normalizeProveedorName) —
      // sin esto, Top Proveedores en /ventas mostraba "PANADERIA",
      // "Panadería" y "panaderia y pasteleria" como tres proveedores
      // distintos en vez de uno solo.
      proveedor: normalizeProveedorName(r.proveedor),
      subtipo: r.subtipo,
      ...(r.origenDatos ? { origenDatos: r.origenDatos } : {}),
    }));

  return {
    kpi: hastaHoy.kpi,
    chartData: hastaHoy.chartData,
    gastosPorMes: hastaHoy.gastosPorMes,
    gastosPorMesSucursal: hastaHoy.gastosPorMesSucursal,
    porSucursal: hastaHoy.porSucursal,
    topProveedores: hastaHoy.topProveedores,
    porMedioPago: hastaHoy.porMedioPago,
    registrosDiariosGastos,
    facturasSinFecha,
    ultimosRegistros: originalRecords.slice(-10).reverse(),
    finDeMes,
  };
}

async function transitionData(req: NextRequest, actor: NonNullable<ReturnType<typeof getRecordsActor>>, cutovers: ExpenseCutovers) {
  const local = actor.role === 'local' ? actor.branch : null;
  const minDate = local ? cutoverFor(local, cutovers)
    : Object.values(cutovers).sort()[0];
  const localPreview = usesAnalysisFixtures();
  if (!localPreview && getLocalesConfig().length === 0) throw new Error('Falta la fuente histórica de facturas.');
  const historical = localPreview
    ? { registros: previewExpenseSheets().flatMap(({ sucursal, rows }) => parseLocalVentas(sucursal, rows).registros), sinFecha: [] }
    : await withCacheSWR('ventas-facturas-sheets-v1', readSheetExpenses);
  const { invoices, transfers } = minDate
    ? await loadAnalysisRows(req.cookies.get(SESSION_COOKIE)?.value, local, minDate)
    : { invoices: [], transfers: [] };
  const merged = mergeAnalysisExpenses(historical.registros, invoices, transfers, cutovers, local);
  const sinFecha = historical.sinFecha.filter((row) => !local || normalizeBranch(row.sucursal) === local);
  return recordsReply({
    ok: true,
    ...(buildVentasData(merged, sinFecha) ?? { registros: [], kpi: null, chartData: [] }),
    gastosEnTransicion: localPreview ? 'prueba' : 'activo',
  });
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;

  const rawCutovers = isIsolatedAnalysisPreview() ? process.env.GESTION_LOCALES_CORTE_GASTOS : undefined;
  if (rawCutovers !== undefined) {
    const actor = getRecordsActor(auth.user);
    if (!actor) return recordsReply({ ok: false, error: 'Tu perfil no tiene acceso al análisis de la transición.' }, 403);
    try {
      const cutovers = parseExpenseCutovers(rawCutovers);
      if (cutovers) return await transitionData(req, actor, cutovers);
    } catch {
      return recordsReply({ ok: false, gastosEnTransicion: 'error', error: 'No se pudieron cargar los gastos de la transición.' }, 503);
    }
  }

  try {
    // Si viene un ?tab= personalizado, leer sin caché (caso especial)
    const { searchParams } = new URL(req.url);
    if (searchParams.get('tab')) {
      const data = await fetchVentasData();
      if (!data) return NextResponse.json({ ok: true, registros: [], kpi: null, chartData: [] });
      return NextResponse.json({ ok: true, ...data });
    }

    const data = await fetchVentasData();
    if (!data) return NextResponse.json({ ok: true, registros: [], kpi: null, chartData: [] });
    return NextResponse.json({ ok: true, ...data });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Error desconocido';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
