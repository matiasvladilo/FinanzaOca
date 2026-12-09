import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const clean = value => String(value ?? '').trim().replace(/\s+/gu, ' ');
/** Misma clave que el índice único del catálogo. */
export const exactKey = value => clean(value).toLowerCase();
export const nameKey = value => exactKey(value).normalize('NFD').replace(/\p{Diacritic}/gu, '')
  .replace(/[^\p{Letter}\p{Number}]+/gu, ' ').trim()
  .replace(/^(?:dist|distrib)\s/u, 'distribuidora ')
  .replace(/\s+(?:s p a|spa|s a|sa|ltda|limitada|e i r l|eirl)$/u, '');

const internalNames = new Map([
  ['panaderia', 'panaderia'], ['pasteleria', 'panaderia'], ['panaderia y pasteleria', 'panaderia'],
  ['distribuidoca', 'distribuidora'], ['distribuidora oca', 'distribuidora'], ['distribuidoraoca', 'distribuidora'],
]);

function validRut(value) {
  const normalized = String(value ?? '').replace(/[.\s-]/gu, '').toUpperCase();
  if (!/^[1-9]\d{6,7}[\dK]$/.test(normalized)) return null;
  const digits = normalized.slice(0, -1).split('').reverse();
  const sum = digits.reduce((total, digit, i) => total + Number(digit) * (2 + i % 6), 0);
  const check = (11 - sum % 11) % 11;
  return normalized.at(-1) === (check === 10 ? 'K' : String(check)) ? normalized : null;
}

// Comparación directa de pares. Una sugerencia A–B no establece equivalencia B–C.
function oneEdit(a, b) {
  if (a.length > b.length) return oneEdit(b, a);
  if (a.length < 8 || b.length - a.length > 1 || a[0] !== b[0]) return false;
  let index = 0;
  while (index < a.length && a[index] === b[index]) index++;
  if (index === a.length) return b.length === a.length + 1;
  return a.slice(index + (a.length === b.length ? 1 : 0)) === b.slice(index + 1);
}

const newStats = () => ({ apariciones: 0, monto: 0, origenes: new Set(), referencias: [] });
function count(stats, row, monto) {
  stats.apariciones++;
  stats.monto += monto;
  if (row.origen) stats.origenes.add(row.origen);
  if (row.origen && row.fila != null && stats.referencias.length < 3) {
    stats.referencias.push(`${row.origen} fila ${row.fila}`);
  }
}
const summarize = stats => ({ ...stats, origenes: [...stats.origenes].sort() });
const byImpact = (a, b) => Math.abs(b.monto) - Math.abs(a.monto) || b.apariciones - a.apariciones;

export function revisarProveedores(filas) {
  if (!Array.isArray(filas)) throw new TypeError('El inventario debe ser un array de filas.');
  const groups = new Map();
  const sinProveedor = newStats();
  for (const row of filas) {
    const original = String(row.proveedor ?? '');
    const key = exactKey(original);
    const monto = row.monto ?? 0;
    if (!Number.isFinite(monto)) throw new TypeError('El inventario debe expresar monto como número finito.');
    if (!key) {
      count(sinProveedor, row, monto);
      continue;
    }

    if (!groups.has(key)) groups.set(key, { ...newStats(), variantes: new Map(), ruts: new Set() });
    const group = groups.get(key);
    count(group, row, monto);
    if (!group.variantes.has(original)) group.variantes.set(original, newStats());
    count(group.variantes.get(original), row, monto);
    const rut = validRut(row.rut);
    if (rut) group.ruts.add(rut);
  }

  const entries = [...groups.values()].map(group => {
    const variantes = [...group.variantes].map(([valor, stats]) => ({ valor, ...summarize(stats) }));
    const preferred = variantes.slice().sort((a, b) => b.apariciones - a.apariciones
      || a.valor.localeCompare(b.valor, 'es'))[0];
    const nombre = clean(preferred.valor);
    const { ruts, ...stats } = group;
    return { ...summarize(stats), nombre, variantes, key: nameKey(nombre), ruts };
  });

  const candidatos = [];
  for (const [i, a] of entries.entries()) {
    for (const b of entries.slice(i + 1)) {
      const rutCompartido = [...a.ruts].some(rut => b.ruts.has(rut));
      const aInterno = internalNames.get(a.key);
      const bInterno = internalNames.get(b.key);
      const interno = aInterno && aInterno === bInterno;
      let evidencia;
      if (rutCompartido) evidencia = 'mismo RUT válido';
      else if (interno) evidencia = 'posible referencia interna';
      else if (a.key.length >= 3 && a.key === b.key) evidencia = 'nombre normalizado';
      else if (!aInterno && !bInterno && oneEdit(a.key, b.key)) evidencia = 'posible error de escritura';
      if (!evidencia) continue;
      const conflicto = new Set([...a.ruts, ...b.ruts]).size > 1;
      const [destino, origen] = a.apariciones >= b.apariciones ? [a, b] : [b, a];
      candidatos.push({ origen: origen.nombre, destino: destino.nombre,
        apariciones: a.apariciones + b.apariciones, monto: a.monto + b.monto,
        origenes: [...new Set([...a.origenes, ...b.origenes])].sort(),
        referencias: [...origen.referencias.slice(0, 2), ...destino.referencias.slice(0, 2)],
        evidencia, conflicto, decision: 'pendiente', revisor: '', motivo: '' });
    }
  }
  const proveedores = entries.map(({ ruts, key, ...entry }) => ({ ...entry, claveDeComparacion: key, conflicto: ruts.size > 1,
    rutVerificado: ruts.size > 0 })).sort((a, b) => byImpact(a,b) || a.nombre.localeCompare(b.nombre, 'es'));
  return { proveedores, candidatos: candidatos.sort(byImpact), sinProveedor: summarize(sinProveedor) };
}

const cell = value => String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/[&<>|`*_[\]\\]/g,
  symbol => `&#${symbol.codePointAt(0)};`);
const clp = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });

function reviewDocument(result) {
  const { proveedores, candidatos, sinProveedor } = result;
  const uniqueRows = proveedores.reduce((count, entry) => count + entry.apariciones, 0);
  const groupsWithVariants = proveedores.filter(entry => entry.variantes.length > 1 || entry.conflicto);
  const rows = candidatos.map((pair, i) => [i + 1, pair.origen, pair.destino, pair.origenes.join(', '),
    pair.apariciones, clp.format(pair.monto), pair.conflicto ? `${pair.evidencia} · RUT en conflicto` : pair.evidencia,
    pair.referencias.join(', '), pair.decision, pair.revisor, pair.motivo]);
  const tableRow = fields => `| ${fields.map(cell).join(' | ')} |`;
  return [
    '# Revisión de proveedores de Gestión de Locales', '',
    `${uniqueRows} filas con proveedor, ${sinProveedor.apariciones} sin proveedor y ${proveedores.length} nombres tras agrupar mayúsculas y espacios.`, '',
    'Marca cada caso como fusionar, mantener separado o aplazar. Confirma el proveedor canónico y registra revisor y motivo. Los pares pueden compartir proveedores, por lo que sus montos sirven para priorizar y no se suman entre sí.', '',
    '## Coincidencias sugeridas', '',
    '| Caso | Variante | Canónico sugerido | Sucursales | Facturas | Importe CLP | Evidencia | Filas de muestra | Decisión | Revisor | Motivo |',
    '| ---: | --- | --- | --- | ---: | ---: | --- | --- | --- | --- | --- |',
    ...rows.map(tableRow), '',
    '## Grupos por mayúsculas y espacios', '',
    '| Nombre sugerido | Textos observados | Facturas | Importe CLP | Sucursales | Revisión |',
    '| --- | --- | ---: | ---: | --- | --- |',
    ...groupsWithVariants.map(p => tableRow([p.nombre, p.variantes.map(v => JSON.stringify(v.valor)).join(', '),
      p.apariciones, clp.format(p.monto), p.origenes.join(', '), p.conflicto ? 'RUT en conflicto' : 'pendiente'])), '',
    '## Inventario de nombres', '',
    '| Nombre | Facturas | Importe CLP | Sucursales |',
    '| --- | ---: | ---: | --- |',
    ...proveedores.map(p => tableRow([p.nombre, p.apariciones, clp.format(p.monto), p.origenes.join(', ')])), '',
  ].join('\n');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [input, outputDir] = process.argv.slice(2);
  if (!input || !outputDir) {
    console.error('Uso: node scripts/revisar-proveedores.mjs <filas.json> <directorio-privado-existente>');
    process.exitCode = 1;
  } else {
    const result = revisarProveedores(JSON.parse(readFileSync(input, 'utf8')));
    writeFileSync(join(outputDir, 'revision-proveedores.json'), JSON.stringify(result, null, 2), { mode: 0o600, flag: 'wx' });
    writeFileSync(join(outputDir, 'revision-proveedores.md'), reviewDocument(result), { mode: 0o600, flag: 'wx' });
    console.log(`${result.proveedores.length} nombres, ${result.candidatos.length} pares para revisión, ${result.sinProveedor.apariciones} filas sin proveedor`);
  }
}
