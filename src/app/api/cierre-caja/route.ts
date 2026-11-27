/**
 * GET /api/cierre-caja
 * Lee "Cierre de Caja" de los 4 locales en paralelo y combina los datos.
 *
 * Columnas usadas (mismas en los 4 sheets):
 *   Local, Fecha, Mes, Efectivo Final, Tarjeta, Transferencias, Total Venta
 */

import { type NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-api';
import { readSheet, getLocalesConfig } from '@/lib/google-sheets';
import { parseMonto, parseFecha, getMesLabel, findHeader } from '@/lib/data/parsers';
import { withCacheSWR } from '@/lib/data/cache';
import { getRecordsActor, normalizeBranch } from '@/lib/gestion-locales/authorization';
import { usesAnalysisFixtures } from '@/lib/gestion-locales/analysis-preview';
import { cutoverFor, financialBranchName, parseExpenseCutovers, type ExpenseCutovers } from '@/lib/gestion-locales/analysis-merge';
import { loadCashAnalysisRows } from '@/lib/gestion-locales/analysis-store';
import type { RecordsBranch } from '@/lib/gestion-locales/invoice-contract';
import { SESSION_COOKIE } from '@/lib/session-cookies';

const CACHE_KEY = 'cierre-caja-v3';
const cierresFicticios = [
  ['La Reina', '31/08/2026', 1_000_000],
  ['La Reina', '04/09/2026', 2_000_000],
  ['Bilbao', '31/08/2026', 600_000],
  ['Bilbao', '04/09/2026', 1_000_000],
] as const;

async function fetchLocalCierreCaja(nombre: string, sheetId: string, tab: string) {
  const rows = await readSheet(sheetId, `${tab}!A1:J5000`);
  if (rows.length < 2) return [];

  const [headers, ...data] = rows;
  const idx = {
    fecha:      findHeader(headers, 'Fecha', 'FECHA', 'fecha'),
    mes:        findHeader(headers, 'Mes', 'MES', 'mes'),
    efectivo:   findHeader(headers, 'Efectivo Final', 'Efectivo', 'EFECTIVO', 'Efectivo final', 'Caja Efectivo'),
    tarjeta:    findHeader(headers, 'Tarjeta', 'Tarjetas', 'TARJETA', 'Débito', 'Debito', 'Caja Tarjeta'),
    transf:     findHeader(headers, 'Transferencias', 'Transferencia', 'TRANSFERENCIAS', 'Transf', 'Caja Transferencia'),
    totalVenta: findHeader(headers, 'Total Venta', 'Total Ventas', 'TOTAL VENTA', 'TOTAL VENTAS', 'Total', 'Venta Total', 'Ventas Total', 'Venta'),
  };

  // Warn in dev when a critical header isn't found
  if (idx.totalVenta === -1) {
    console.warn(`[cierre-caja] "${nombre}": columna Total Venta no encontrada. Headers: ${headers.join(', ')}`);
  }

  return data
    .filter(r => {
      // Si tenemos columna de totalVenta, filtrar por ella; si no, exigir al menos fecha
      if (idx.totalVenta !== -1) return r[idx.totalVenta];
      return r[idx.fecha] ?? r[0]; // fila no vacía
    })
    .map((r, i) => {
      const fecha    = parseFecha(r[idx.fecha] ?? '');
      const mes      = fecha.mes; // usar fecha de venta, no columna Mes
      const efectivo = parseMonto(r[idx.efectivo] ?? '');
      const tarjeta  = parseMonto(r[idx.tarjeta]  ?? '');
      const transf   = parseMonto(r[idx.transf]   ?? '');
      // Fallback: si no hay columna Total Venta, sumar los medios de pago
      const totalVenta = idx.totalVenta !== -1
        ? parseMonto(r[idx.totalVenta] ?? '')
        : efectivo + tarjeta + transf;
      return {
        id:   i + 1,
        local: nombre,
        fecha:     r[idx.fecha] ?? '',
        fechaISO:  fecha.iso,
        mes,
        anio:      fecha.anio,
        efectivo,
        tarjeta,
        transf,
        totalVenta,
      };
    })
    .filter(r => r.totalVenta > 0); // descartar filas vacías
}

export async function fetchCierreCajaData() {
  return withCacheSWR(CACHE_KEY, fetchCierreCajaRaw);
}

async function fetchCierreCajaRaw() {
  const locales = getLocalesConfig();

  // Leer los 4 sheets en paralelo
  const results = await Promise.allSettled(
    locales.map(l => fetchLocalCierreCaja(l.nombre, l.id, l.tabs.cierreCaja))
  );

  // Si algún local falló (hipo transitorio de la API de Sheets, cuota, etc.),
  // esto TIENE que tirar error en vez de seguir con lo parcial. withCacheSWR
  // cachea lo que sea que devuelva esta función como si fuera válido — si
  // acá devolviéramos igual el resultado parcial, un fallo de 2 segundos
  // quedaría "congelado" mostrando datos incompletos hasta por 30 minutos.
  // Tirando error acá: en caché frío el request falla visible (mejor que
  // ceros silenciosos); en revalidación de caché vencido, withCacheSWR ya
  // atrapa el error y sigue sirviendo el último dato bueno sin pisarlo.
  const fallidos = results
    .map((r, i) => (r.status === 'rejected' ? locales[i].nombre : null))
    .filter((n): n is string => n !== null);
  if (fallidos.length > 0) {
    throw new Error(`[cierre-caja] Falló la lectura de: ${fallidos.join(', ')}`);
  }

  const registros = results.flatMap(r => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof fetchLocalCierreCaja>>>).value);
  return agregarCierreCaja(registros);
}

type CierreParaAnalisis = Omit<Awaited<ReturnType<typeof fetchLocalCierreCaja>>[number], 'id'> & {
  id: number | string;
  origenDatos?: 'sheets' | 'supabase';
};

function agregarCierreCaja(registros: CierreParaAnalisis[]) {
  if (registros.length === 0) return null;

  // ── KPI global ──────────────────────────────────────────────────────────
  const totalVentas   = registros.reduce((s, r) => s + r.totalVenta, 0);
  const totalEfectivo = registros.reduce((s, r) => s + r.efectivo,   0);
  const totalTarjeta  = registros.reduce((s, r) => s + r.tarjeta,    0);
  const totalTransf   = registros.reduce((s, r) => s + r.transf,     0);

  const ANIO_ACTUAL = new Date().getFullYear();

  // ── Gráfico por mes ─────────────────────────────────────────────────────
  const porMes: Record<string, { mes: number; anio: number; ventas: number; efectivo: number; tarjeta: number; transf: number }> = {};
  for (const r of registros) {
    if (!r.mes || r.anio < 2020 || r.anio > ANIO_ACTUAL) continue;
    const key = `${r.anio}-${String(r.mes).padStart(2, '0')}`;
    if (!porMes[key]) porMes[key] = { mes: r.mes, anio: r.anio, ventas: 0, efectivo: 0, tarjeta: 0, transf: 0 };
    porMes[key].ventas   += r.totalVenta;
    porMes[key].efectivo += r.efectivo;
    porMes[key].tarjeta  += r.tarjeta;
    porMes[key].transf   += r.transf;
  }

  const chartData = Object.entries(porMes)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, v]) => ({
      fecha:    getMesLabel(v.mes, v.anio),
      ventas:   v.ventas,
      efectivo: v.efectivo,
      tarjeta:  v.tarjeta,
      transf:   v.transf,
    }));

  // ── Por local ───────────────────────────────────────────────────────────
  const porLocal: Record<string, { ventas: number; efectivo: number; tarjeta: number; transf: number; cierres: number }> = {};
  for (const r of registros) {
    if (!porLocal[r.local]) porLocal[r.local] = { ventas: 0, efectivo: 0, tarjeta: 0, transf: 0, cierres: 0 };
    porLocal[r.local].ventas   += r.totalVenta;
    porLocal[r.local].efectivo += r.efectivo;
    porLocal[r.local].tarjeta  += r.tarjeta;
    porLocal[r.local].transf   += r.transf;
    porLocal[r.local].cierres++;
  }

  // ── Por local × mes ──────────────────────────────────────────────────
  type MesSlice = { ventas: number; efectivo: number; tarjeta: number; transf: number };
  const porLocalMes: Record<string, Record<string, MesSlice>> = {};
  for (const r of registros) {
    if (!r.mes || r.anio < 2020 || r.anio > ANIO_ACTUAL) continue;
    const key = `${r.anio}-${String(r.mes).padStart(2, '0')}`;
    if (!porLocalMes[r.local]) porLocalMes[r.local] = {};
    if (!porLocalMes[r.local][key]) porLocalMes[r.local][key] = { ventas: 0, efectivo: 0, tarjeta: 0, transf: 0 };
    porLocalMes[r.local][key].ventas   += r.totalVenta;
    porLocalMes[r.local][key].efectivo += r.efectivo;
    porLocalMes[r.local][key].tarjeta  += r.tarjeta;
    porLocalMes[r.local][key].transf   += r.transf;
  }

  const mesesDisponibles = Object.keys(porMes).sort();

  // ── Medio de pago (%) ──────────────────────────────────────────────────
  const medioPago = totalVentas > 0 ? {
    efectivo: Math.round((totalEfectivo / totalVentas) * 100),
    tarjeta:  Math.round((totalTarjeta  / totalVentas) * 100),
    transf:   Math.round((totalTransf   / totalVentas) * 100),
  } : { efectivo: 0, tarjeta: 0, transf: 0 };

  // ── Registros diarios ─────────────────────────────────────────────────
  const registrosDiarios = registros
    .filter(r => r.fechaISO)
    .map(r => ({
      fecha:    r.fechaISO,
      local:    r.local,
      ventas:   r.totalVenta,
      efectivo: r.efectivo,
      tarjeta:  r.tarjeta,
      transf:   r.transf,
      ...(r.origenDatos ? { origenDatos: r.origenDatos } : {}),
    }));

  return {
    kpi: { totalVentas, totalEfectivo, totalTarjeta, totalTransf, totalCierres: registros.length },
    chartData,
    porLocal,
    porLocalMes,
    mesesDisponibles,
    medioPago,
    registrosDiarios,
    ultimosCierres: registros.slice(-5).reverse(),
  };
}

async function previewCashData(session: string | undefined, scope: RecordsBranch | null, cutovers: ExpenseCutovers) {
  const minDate = scope ? cutoverFor(scope, cutovers) : Object.values(cutovers).sort()[0];
  const recorded = minDate ? await loadCashAnalysisRows(session, scope, minDate) : [];
  const rows: CierreParaAnalisis[] = [];
  for (const [index, [local, fecha, totalVenta]] of cierresFicticios.entries()) {
    const branch = normalizeBranch(local);
    if (scope && branch !== scope) continue;
    const { iso, mes, anio } = parseFecha(fecha);
    const cutoff = cutoverFor(branch, cutovers);
    if (cutoff && iso >= cutoff) continue;
    rows.push({
      id: index + 1, local, fecha, fechaISO: iso, mes, anio,
      efectivo: 0, tarjeta: totalVenta, transf: 0, totalVenta, origenDatos: 'sheets',
    });
  }
  for (const record of recorded) {
    if (scope && record.branch !== scope) continue;
    const cutoff = cutoverFor(record.branch, cutovers);
    const local = financialBranchName(record.branch);
    if (!cutoff || !local || record.fecha < cutoff) continue;
    const [year, month, day] = record.fecha.split('-');
    rows.push({
      id: record.id, local, fecha: `${day}/${month}/${year}`, fechaISO: record.fecha,
      mes: Number(month), anio: Number(year), efectivo: record.efectivo, tarjeta: record.tarjetas,
      transf: record.transferencias, totalVenta: record.total_ventas, origenDatos: 'supabase',
    });
  }
  return agregarCierreCaja(rows.sort((a, b) => a.fechaISO.localeCompare(b.fechaISO)));
}

export async function GET(req: NextRequest) {
  const preview = usesAnalysisFixtures();
  try {
    let data: Awaited<ReturnType<typeof fetchCierreCajaData>>;
    if (preview) {
      const auth = await requireAuth(req);
      if (auth instanceof NextResponse) return auth;
      const actor = getRecordsActor(auth.user);
      if (!actor) return NextResponse.json({ ok: false, error: 'Acceso denegado' }, { status: 403 });

      const cutovers = parseExpenseCutovers(process.env.GESTION_LOCALES_CORTE_GASTOS);
      if (!cutovers) throw new Error('Falta la fecha de corte.');
      data = await previewCashData(req.cookies.get(SESSION_COOKIE)?.value, actor.role === 'local' ? actor.branch : null, cutovers);
    } else {
      data = await fetchCierreCajaData();
    }
    const responseInit = preview ? { headers: { 'Cache-Control': 'private, no-store' } } : undefined;
    if (!data) {
      return NextResponse.json({
        ok: true,
        kpi: null, chartData: [], porLocal: {}, porLocalMes: {},
        mesesDisponibles: [], medioPago: { efectivo: 0, tarjeta: 0, transf: 0 },
        registrosDiarios: [],
      }, responseInit);
    }
    return NextResponse.json({ ok: true, ...data }, responseInit);
  } catch (error: unknown) {
    if (preview) return NextResponse.json({
      ok: false, ventasEnTransicion: 'error', error: 'No se pudieron cargar los cierres de la transición.',
    }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
    const message = error instanceof Error ? error.message : 'Error desconocido';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
