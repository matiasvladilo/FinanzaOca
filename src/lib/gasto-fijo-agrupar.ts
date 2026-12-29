// src/lib/gasto-fijo-agrupar.ts
import type { GastoFijoCategoria, GastoFijoData, GastoFijoLocal, GastoIndirectoData } from '@/lib/gasto-fijo';

// Mismo orden que las pestañas de la planilla: el informe no cambia de orden al cambiar de fuente.
const LOCALES: readonly [string, string][] = [
  ['la-reina', 'La Reina'], ['pv', 'PV'], ['pt', 'PT'], ['bilbao', 'Bilbao'], ['produccion', 'Producción'],
];

function porCategoria(filas: readonly { categoria: string; monto: number }[]): GastoFijoCategoria[] {
  const mapa: Record<string, number> = {};
  for (const { categoria, monto } of filas) {
    const cat = categoria.trim() || 'Sin categoría';
    mapa[cat] = (mapa[cat] ?? 0) + monto;
  }
  return Object.entries(mapa).map(([categoria, monto]) => ({ categoria, monto })).sort((a, b) => b.monto - a.monto);
}

export function agruparGastosFijos(filas: readonly { destino: string; categoria: string; monto: number }[]) {
  const porLocal: GastoFijoLocal[] = LOCALES
    .map(([destino, local]) => {
      const categorias = porCategoria(filas.filter((f) => f.destino === destino));
      return { local, total: categorias.reduce((s, c) => s + c.monto, 0), categorias };
    })
    .filter((l) => l.total > 0);
  const indirectas = porCategoria(filas.filter((f) => f.destino === 'indirecto'));
  const fijo: GastoFijoData = { porLocal, totalGeneral: porLocal.reduce((s, l) => s + l.total, 0) };
  const indirecto: GastoIndirectoData = { categorias: indirectas, total: indirectas.reduce((s, c) => s + c.monto, 0) };
  return { fijo, indirecto };
}
