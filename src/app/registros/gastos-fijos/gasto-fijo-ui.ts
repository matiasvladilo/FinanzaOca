// src/app/registros/gastos-fijos/gasto-fijo-ui.ts
export type LineaBorrador = { clave: string; categoria: string; monto: string; nota: string };

let siguiente = 0;
const nuevaClave = () => `linea-${++siguiente}`;

export function lineaVacia(): LineaBorrador {
  return { clave: nuevaClave(), categoria: '', monto: '', nota: '' };
}

export function borradorDesdeMes(gastos: readonly { categoria: string; monto: number; nota: string | null }[]): LineaBorrador[] {
  return gastos.map((g) => ({ clave: nuevaClave(), categoria: g.categoria, monto: String(g.monto), nota: '' }));
}

/** "1.209.000" → 1209000. Vacío o inválido → null. */
export function montoDesdeTexto(texto: string): number | null {
  // Solo dígitos o miles bien agrupados: "1209000.00" no puede volverse 120900000.
  const grupo = /^(?:\$\s*)?(\d+|\d{1,3}(?:\.\d{3})+)$/.exec(texto.trim());
  if (!grupo) return null;
  const n = Number(grupo[1].replace(/\./g, ''));
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function totalBorrador(lineas: readonly LineaBorrador[]) {
  return lineas.reduce((s, l) => s + (montoDesdeTexto(l.monto) ?? 0), 0);
}

const claveCategoria = (c: string) => c.replace(/\s+/g, ' ').trim().toLowerCase();

export function categoriasRepetidas(lineas: readonly LineaBorrador[], existentes: readonly { categoria: string }[]) {
  const ya = new Set(existentes.map((e) => claveCategoria(e.categoria)));
  return new Set(lineas.map((l) => claveCategoria(l.categoria)).filter((c) => c && ya.has(c)));
}

export function mesAnteriorKey(key: string) {
  const [y, m] = key.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}
