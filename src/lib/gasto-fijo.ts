/**
 * Gasto Fijo — lector para informes y asistente
 *
 * La fuente la elige GASTO_FIJO_FUENTE: la planilla (por defecto) o Supabase.
 * En la planilla, cada local tiene su propia hoja (La Reina, PV, PT, Bilbao) con columnas:
 *   local | categoria | monto | mes | año
 *
 * Exporta fetchGastoFijoForReport para ser usado internamente por /api/informes/generate.
 */

import { readSheet } from '@/lib/google-sheets';
import { agruparGastosFijos } from '@/lib/gasto-fijo-agrupar';
import { readGastosFijosRegistrados } from '@/lib/gestion-locales/gasto-fijo-store';

const SHEET_ID = () => process.env.SHEET_GASTO_FIJO_ID ?? '';
const fuente = () => (process.env.GASTO_FIJO_FUENTE === 'supabase' ? 'supabase' : 'sheets');

// Pestaña → destino del módulo.
const TABS: readonly [string, string][] = [
  ['LAREINA', 'la-reina'], ['PV', 'pv'], ['PT', 'pt'], ['BILBAO', 'bilbao'], ['PRODUCCION', 'produccion'], ['GASTOINDIRECTO', 'indirecto'],
];
// Cada informe lee solo sus pestañas: leer las seis dos veces duplicaría el gasto de cuota de Sheets,
// y una pestaña rechazada por cuota se omite del total.
const TABS_LOCALES = TABS.filter(([, destino]) => destino !== 'indirecto');
const TABS_INDIRECTO = TABS.filter(([, destino]) => destino === 'indirecto');

export interface GastoFijoCategoria {
  categoria: string;
  monto: number;
}

export interface GastoFijoLocal {
  local: string;
  total: number;
  categorias: GastoFijoCategoria[];
}

export interface GastoFijoData {
  porLocal: GastoFijoLocal[];
  totalGeneral: number;
}

export interface GastoIndirectoData {
  categorias: GastoFijoCategoria[];
  total: number;
}

// ── Construir lista de (año, mes) que cubre el rango fechaDesde..fechaHasta ──

function monthsInRange(fechaDesde: string, fechaHasta: string): Set<string> {
  const [yearFrom, monthFrom] = fechaDesde.split('-').map(Number);
  const [yearTo, monthTo]     = fechaHasta.split('-').map(Number);
  const set = new Set<string>();
  let y = yearFrom, m = monthFrom;
  while (y * 12 + m <= yearTo * 12 + monthTo) {
    set.add(`${y}-${m}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return set;
}

// ── Normaliza header: minúsculas sin tildes para matching robusto ─────────────

function normalizeHeader(s: string): string {
  return s.toLowerCase()
    .replace(/á/g, 'a').replace(/é/g, 'e').replace(/í/g, 'i')
    .replace(/ó/g, 'o').replace(/ú/g, 'u').replace(/ñ/g, 'n')
    .trim();
}

// ── Parsear monto: acepta "1.234.567", "1234567", "1234,5" ───────────────────

function parseMonto(s: string): number {
  if (!s) return 0;
  const cleaned = s.replace(/\./g, '').replace(',', '.').replace(/[^0-9.-]/g, '');
  return parseFloat(cleaned) || 0;
}

// ── Lectura según la fuente ───────────────────────────────────────────────────

async function filasDePlanilla(fechaDesde: string, fechaHasta: string, tabs: typeof TABS) {
  const id = SHEET_ID();
  if (!id) {
    console.warn('[GastoFijo] SHEET_GASTO_FIJO_ID no configurado');
    return [];
  }
  const meses = monthsInRange(fechaDesde, fechaHasta);
  const resultados = await Promise.allSettled(tabs.map(async ([tab, destino]) => {
    const raw = await readSheet(id, `${tab}!A1:ZZ`);
    if (!raw.length) return [];
    const headers = raw[0].map(normalizeHeader);
    const idx = {
      cat: headers.findIndex((h) => h === 'categoria'),
      monto: headers.findIndex((h) => h === 'monto'),
      mes: headers.findIndex((h) => h === 'mes'),
      anio: headers.findIndex((h) => h === 'ano' || h === 'año'),
    };
    return raw.slice(1)
      .filter((row) => {
        const mes = parseInt(row[idx.mes] ?? '', 10);
        const anio = parseInt(row[idx.anio] ?? '', 10);
        return !isNaN(mes) && !isNaN(anio) && meses.has(`${anio}-${mes}`);
      })
      .map((row) => ({ destino, categoria: row[idx.cat] ?? '', monto: parseMonto(row[idx.monto] ?? '') }));
  }));
  return resultados.flatMap((r) => {
    if (r.status === 'rejected') console.error('[GastoFijo] Error leyendo pestaña:', r.reason);
    return r.status === 'fulfilled' ? r.value : [];
  });
}

async function filas(fechaDesde: string, fechaHasta: string, tabs: typeof TABS) {
  if (fuente() === 'supabase') {
    const [ad, md] = fechaDesde.split('-').map(Number);
    const [ah, mh] = fechaHasta.split('-').map(Number);
    return readGastosFijosRegistrados({ anio: ad, mes: md }, { anio: ah, mes: mh });
  }
  return filasDePlanilla(fechaDesde, fechaHasta, tabs);
}

export async function fetchGastoFijoForReport(fechaDesde: string, fechaHasta: string): Promise<GastoFijoData> {
  return agruparGastosFijos(await filas(fechaDesde, fechaHasta, TABS_LOCALES)).fijo;
}

export async function fetchGastoIndirectoForReport(fechaDesde: string, fechaHasta: string): Promise<GastoIndirectoData> {
  try {
    return agruparGastosFijos(await filas(fechaDesde, fechaHasta, TABS_INDIRECTO)).indirecto;
  } catch (err) {
    console.warn('[GastoIndirecto] Error leyendo gasto indirecto:', err);
    return { categorias: [], total: 0 };
  }
}
