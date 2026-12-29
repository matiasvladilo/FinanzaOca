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

/**
 * Una merma corporativa no anota un producto: en la columna de producto va
 * la persona a la que se le entregó. Medido sobre el histórico, son 535 de
 * las 2.505 filas y traen 26 valores distintos, casi todos nombres. Sin esta
 * separación, los nombres de las personas terminarían en el catálogo de
 * productos.
 */
export function esCorporativa(fila) {
  const tipo = String(fila?.tipo ?? '')
    .normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/\s+/gu, ' ').trim().toLowerCase();
  return tipo.startsWith('corporativ');
}

/** Los cuatro catálogos en una pasada, cada uno sobre las filas que le tocan. */
export function extraerCatalogos(filas) {
  const corporativas = filas.filter(esCorporativa);
  const resto = filas.filter((fila) => !esCorporativa(fila));
  return {
    proveedor: agruparValores(filas, 'proveedor'),
    tipo_merma: agruparValores(filas, 'tipo'),
    producto_merma: agruparValores(resto, 'producto'),
    persona_retiro: agruparValores(corporativas, 'producto'),
  };
}

function main() {
  const [entrada, salida] = process.argv.slice(2);
  if (!entrada || !salida) {
    console.error('Uso: node scripts/extraer-catalogos.mjs <filas.json> <salida.json>');
    process.exitCode = 1;
    return;
  }
  const filas = JSON.parse(readFileSync(entrada, 'utf8'));
  const resultado = extraerCatalogos(filas);
  writeFileSync(salida, JSON.stringify(resultado, null, 2));
  for (const [catalogo, grupos] of Object.entries(resultado)) {
    const conVariantes = grupos.filter((grupo) => grupo.variantes.length > 1).length;
    console.log(`${catalogo}: ${grupos.length} valores, ${conVariantes} con más de una variante`);
  }
}

const invocadoDirecto = process.argv[1]?.endsWith('extraer-catalogos.mjs');
if (invocadoDirecto) main();
