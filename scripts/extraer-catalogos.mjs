import { readFileSync, writeFileSync } from 'node:fs';

/** Misma normalización que el índice único de la tabla de catálogos. */
function clave(valor) {
  return String(valor ?? '').replace(/\s+/gu, ' ').trim().toLowerCase();
}

/**
 * Agrupa los valores distintos de un campo. Devuelve, por grupo, la variante
 * más frecuente como valor propuesto y todas las variantes encontradas: ver
 * las variantes juntas es el punto del ejercicio, porque es la primera vez
 * que se puede medir cuántas formas del mismo nombre conviven.
 */
export function agruparValores(filas, campo) {
  const grupos = new Map();
  for (const fila of filas) {
    const crudo = fila?.[campo];
    const id = clave(crudo);
    if (!id) continue;
    const grupo = grupos.get(id) ?? { apariciones: 0, conteos: new Map() };
    grupo.apariciones += 1;
    grupo.conteos.set(crudo, (grupo.conteos.get(crudo) ?? 0) + 1);
    grupos.set(id, grupo);
  }
  return [...grupos.values()]
    .map(({ apariciones, conteos }) => {
      const variantes = [...conteos.keys()];
      const valor = variantes.reduce(
        (mejor, actual) => (conteos.get(actual) > conteos.get(mejor) ? actual : mejor),
        variantes[0],
      );
      return { valor, apariciones, variantes };
    })
    .sort((a, b) => b.apariciones - a.apariciones || a.valor.localeCompare(b.valor));
}

const CAMPOS = [
  ['proveedor', 'proveedor'],
  ['tipo_merma', 'tipo'],
  ['producto_merma', 'producto'],
];

function main() {
  const [entrada, salida] = process.argv.slice(2);
  if (!entrada || !salida) {
    console.error('Uso: node scripts/extraer-catalogos.mjs <filas.json> <salida.json>');
    process.exitCode = 1;
    return;
  }
  const filas = JSON.parse(readFileSync(entrada, 'utf8'));
  const resultado = Object.fromEntries(
    CAMPOS.map(([catalogo, campo]) => [catalogo, agruparValores(filas, campo)]),
  );
  writeFileSync(salida, JSON.stringify(resultado, null, 2));
  for (const [catalogo, grupos] of Object.entries(resultado)) {
    const conVariantes = grupos.filter((grupo) => grupo.variantes.length > 1).length;
    console.log(`${catalogo}: ${grupos.length} valores, ${conVariantes} con más de una variante`);
  }
}

const invocadoDirecto = process.argv[1]?.endsWith('extraer-catalogos.mjs');
if (invocadoDirecto) main();
