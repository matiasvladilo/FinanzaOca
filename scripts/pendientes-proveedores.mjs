import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { clean, exactKey, nameKey } from './revisar-proveedores.mjs';

/**
 * Cruza el inventario de Facturas con el catálogo de proveedores ya cargado y
 * devuelve lo que falta decidir. El cruce usa `exactKey`, la misma clave del
 * índice único del catálogo, para que lo que aquí figura como cargado sea
 * exactamente lo que el selector ya ofrece.
 *
 * La vigencia se propone, no se decide: un proveedor sin facturas recientes
 * puede seguir vigente y uno reciente puede ser un error de digitación. La
 * columna existe para ordenar la conversación con Finanzas.
 */

/** Meses enteros entre dos fechas ISO. */
function mesesEntre(desde, hasta) {
  const [a1, m1, d1] = desde.split('-').map(Number);
  const [a2, m2, d2] = hasta.split('-').map(Number);
  return (a2 - a1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
}

const sinPlural = key => key.replace(/e?s$/u, '');

/**
 * Palabras de al menos tres letras. Los nombres cortos no aportan: comparar
 * por "de" o "la" emparejaría cualquier cosa.
 */
const palabras = valor => new Set(nameKey(valor).split(' ').filter(palabra => palabra.length > 2));

/**
 * Compara dos nombres por las palabras que comparten. Es más amplio que las
 * heurísticas de `revisar-proveedores.mjs`, que piden el nombre normalizado
 * completo o un solo error de tipeo, y por eso encuentra los casos que esas
 * dejan pasar: el orden invertido y el nombre con una palabra de más. A
 * cambio produce falsos positivos cuando una entrada es un producto y no un
 * proveedor, así que la decisión sigue siendo de una persona.
 */
function porPalabras(a, b) {
  const unas = palabras(a);
  const otras = palabras(b);
  if (!unas.size || !otras.size) return null;
  const comunes = [...unas].filter(palabra => otras.has(palabra));
  if (!comunes.length) return null;
  if (unas.size === otras.size && comunes.length === unas.size) return 'mismas palabras en otro orden';
  // Una palabra larga en común evita emparejar por un token genérico corto.
  if (comunes.length === Math.min(unas.size, otras.size) && comunes.some(palabra => palabra.length >= 5)) {
    return 'una contiene a la otra';
  }
  return null;
}

export function pendientesProveedores(filas, entradas, options = {}) {
  if (!Array.isArray(filas) || !Array.isArray(entradas)) throw new TypeError('Se requieren dos listas.');
  const { hoy, umbralMeses = 3 } = options;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(hoy ?? ''))) throw new TypeError('Se requiere `hoy` como fecha ISO.');

  // ── Catálogo ────────────────────────────────────────────────────────────────
  const catalogo = new Map();
  for (const entrada of entradas) {
    const valor = clean(entrada.valor);
    const key = exactKey(valor);
    if (!key) throw new TypeError('El catálogo tiene una entrada sin valor.');
    if (catalogo.has(key)) throw new TypeError(`Clave de catálogo repetida: ${valor}`);
    catalogo.set(key, { valor, estado: entrada.estado, destino: entrada.destino ?? null });
  }
  for (const { valor, estado, destino } of catalogo.values()) {
    if (estado !== 'descartado') continue;
    if (!destino || !catalogo.has(exactKey(destino))) {
      throw new TypeError(`La fusión de ${valor} apunta a un destino ausente del catálogo.`);
    }
  }
  const aprobados = [...catalogo.values()].filter(e => e.estado === 'aprobado');
  const aprobadoPorNombre = new Map(aprobados.map(e => [nameKey(e.valor), e.valor]));

  // ── Inventario ──────────────────────────────────────────────────────────────
  const grupos = new Map();
  let sinProveedor = 0;
  let filasTotales = 0;
  let montoTotal = 0;
  for (const fila of filas) {
    const monto = fila.monto ?? 0;
    if (!Number.isFinite(monto)) throw new TypeError('El inventario debe expresar monto como número finito.');
    const original = clean(fila.proveedor);
    montoTotal += monto;
    if (!original) {
      sinProveedor++;
      continue;
    }
    filasTotales++;
    const key = exactKey(original);
    if (!grupos.has(key)) {
      grupos.set(key, { apariciones: 0, monto: 0, variantes: new Map(), origenes: new Set(), referencias: [], ultimo: null });
    }
    const grupo = grupos.get(key);
    grupo.apariciones++;
    grupo.monto += monto;
    grupo.variantes.set(original, (grupo.variantes.get(original) ?? 0) + 1);
    if (fila.origen) grupo.origenes.add(fila.origen);
    if (fila.origen && fila.fila != null && grupo.referencias.length < 3) {
      grupo.referencias.push(`${fila.origen} fila ${fila.fila}`);
    }
    const vencimiento = fila.vencimiento ?? null;
    if (vencimiento && (!grupo.ultimo || vencimiento > grupo.ultimo)) grupo.ultimo = vencimiento;
  }

  const porImpacto = (a, b) => Math.abs(b.monto) - Math.abs(a.monto)
    || b.apariciones - a.apariciones
    || a.nombre.localeCompare(b.nombre, 'es');

  const cargados = [];
  const fusionados = [];
  const porDecidir = [];
  let filasCubiertas = 0;
  let montoCubierto = 0;

  for (const [key, grupo] of grupos) {
    const variantes = [...grupo.variantes.keys()].sort((a, b) => a.localeCompare(b, 'es'));
    // El nombre propuesto es la variante más escrita, que es la que el equipo
    // va a reconocer; el empate se resuelve alfabéticamente para ser estable.
    const entrada = {
      nombre: variantes.reduce((mejor, actual) =>
        (grupo.variantes.get(actual) > grupo.variantes.get(mejor) ? actual : mejor), variantes[0]),
      variantes,
      apariciones: grupo.apariciones,
      monto: grupo.monto,
      origenes: [...grupo.origenes].sort(),
      referencias: grupo.referencias,
      ultimoVencimiento: grupo.ultimo,
    };
    const enCatalogo = catalogo.get(key);
    if (enCatalogo?.estado === 'aprobado') {
      cargados.push({ ...entrada, nombre: enCatalogo.valor });
      filasCubiertas += grupo.apariciones;
      montoCubierto += grupo.monto;
      continue;
    }
    if (enCatalogo?.estado === 'descartado') {
      fusionados.push({ ...entrada, nombre: enCatalogo.valor, destino: enCatalogo.destino });
      filasCubiertas += grupo.apariciones;
      montoCubierto += grupo.monto;
      continue;
    }
    const equivalenteAprobado = aprobadoPorNombre.get(nameKey(entrada.nombre)) ?? null;
    // Hay facturas con vencimiento futuro, así que la antigüedad se corta en
    // cero: un proveedor no puede llevar meses negativos sin facturar.
    const mesesSinFacturar = grupo.ultimo ? Math.max(0, mesesEntre(grupo.ultimo, hoy)) : null;
    const sugerencia = equivalenteAprobado
      ? 'fusionar'
      : mesesSinFacturar == null || mesesSinFacturar > umbralMeses
        ? 'revisar vigencia'
        : 'vigente';
    porDecidir.push({ ...entrada, equivalenteAprobado, mesesSinFacturar, sugerencia });
  }

  // ── Avisos sobre el catálogo ────────────────────────────────────────────────
  // Pares ya aprobados por separado que probablemente sean la misma entidad.
  // El plural se revisa aparte porque `nameKey` no lo normaliza y los nombres
  // cortos ("PALTA" y "PALTAS") quedan fuera del chequeo de digitación.
  const aprobadosParecidos = [];
  for (const [i, a] of aprobados.entries()) {
    for (const b of aprobados.slice(i + 1)) {
      const claveA = nameKey(a.valor);
      const claveB = nameKey(b.valor);
      if (claveA === claveB) aprobadosParecidos.push({ a: a.valor, b: b.valor, evidencia: 'nombre normalizado' });
      else if (claveA !== claveB && sinPlural(claveA) === sinPlural(claveB)) {
        aprobadosParecidos.push({ a: a.valor, b: b.valor, evidencia: 'singular y plural' });
      }
    }
  }
  // El nombre normalizado es evidencia más fuerte que el plural y va primero.
  aprobadosParecidos.sort((x, y) => (x.evidencia === y.evidencia ? 0 : x.evidencia === 'nombre normalizado' ? -1 : 1)
    || x.a.localeCompare(y.a, 'es') || x.b.localeCompare(y.b, 'es'));

  // Equivalencias posibles entre pendientes, y de un pendiente contra una
  // entrada aprobada. Dos aprobadas se omiten: esas ya están en
  // `aprobadosParecidos`, que las compara con evidencia más estricta.
  const comparables = [
    ...porDecidir.map(e => ({ nombre: e.nombre, estado: 'por decidir', monto: e.monto })),
    ...aprobados.map(e => ({ nombre: e.valor, estado: 'aprobado', monto: 0 })),
  ];
  const equivalenciasPosibles = [];
  for (const [i, a] of comparables.entries()) {
    for (const b of comparables.slice(i + 1)) {
      if (a.estado === 'aprobado' && b.estado === 'aprobado') continue;
      const evidencia = porPalabras(a.nombre, b.nombre);
      if (!evidencia) continue;
      equivalenciasPosibles.push({ a: a.nombre, estadoA: a.estado, b: b.nombre, estadoB: b.estado,
        evidencia, monto: a.monto + b.monto });
    }
  }
  equivalenciasPosibles.sort((x, y) => Math.abs(y.monto) - Math.abs(x.monto)
    || x.a.localeCompare(y.a, 'es'));

  const sinInventario = aprobados
    .filter(e => !grupos.has(exactKey(e.valor)))
    .map(e => e.valor)
    .sort((a, b) => a.localeCompare(b, 'es'));

  return {
    porDecidir: porDecidir.sort(porImpacto),
    cargados: cargados.sort(porImpacto),
    fusionados: fusionados.sort(porImpacto),
    aprobadosParecidos,
    equivalenciasPosibles,
    sinInventario,
    cobertura: { filas: filasCubiertas, filasTotales, monto: montoCubierto, montoTotal },
    totales: {
      nombres: grupos.size,
      cargados: cargados.length,
      fusionados: fusionados.length,
      porDecidir: porDecidir.length,
      sinProveedor,
      montoPorDecidir: porDecidir.reduce((total, e) => total + e.monto, 0),
    },
  };
}

// ── Documento de revisión ─────────────────────────────────────────────────────
const cell = value => String(value ?? '').replace(/[\r\n]+/g, ' ')
  .replace(/[&<>|`*_[\]\\]/g, symbol => `&#${symbol.codePointAt(0)};`);
const clp = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });
const pct = (parte, total) => (total ? `${((parte / total) * 100).toFixed(1)}%` : 'sin datos');

export function documentoPendientes(result, { hoy, umbralMeses = 3 } = {}) {
  const { porDecidir, cargados, fusionados, aprobadosParecidos, equivalenciasPosibles,
    sinInventario, cobertura, totales } = result;
  const fila = campos => `| ${campos.map(cell).join(' | ')} |`;
  const antiguedad = e => (e.mesesSinFacturar == null ? 'sin fecha' : `${e.mesesSinFacturar} meses`);
  return [
    '# Proveedores por decidir · Gestión de Locales', '',
    `Inventario al ${hoy}. El catálogo de staging cubre ${cobertura.filas} de ${cobertura.filasTotales} filas con proveedor (${pct(cobertura.filas, cobertura.filasTotales)}) y ${clp.format(cobertura.monto)} de ${clp.format(cobertura.montoTotal)} CLP (${pct(cobertura.monto, cobertura.montoTotal)}).`, '',
    `De ${totales.nombres} nombres del inventario, ${totales.cargados} ya están aprobados, ${totales.fusionados} ya están fusionados y **${totales.porDecidir} faltan por decidir**, por ${clp.format(totales.montoPorDecidir)} CLP. Hay ${totales.sinProveedor} filas sin proveedor.`, '',
    `Resolvé cada fila como **vigente** (se aprueba en el catálogo), **fusionar** con el canónico que indiques, **no vigente** (no se carga) o **aplazar** con responsable. La sugerencia de vigencia solo mira el último vencimiento contra un umbral de ${umbralMeses} meses: no decide nada.`, '',
    '## Por decidir', '',
    '| # | Nombre | Variantes | Sucursales | Facturas | Importe CLP | Último vencimiento | Antigüedad | Sugerencia | Equivalente aprobado | Decisión | Canónico | Revisor | Motivo |',
    '| ---: | --- | --- | --- | ---: | ---: | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...porDecidir.map((e, i) => fila([i + 1, e.nombre,
      e.variantes.length > 1 ? e.variantes.map(v => JSON.stringify(v)).join(', ') : '',
      e.origenes.join(', '), e.apariciones, clp.format(e.monto), e.ultimoVencimiento ?? 'sin fecha',
      antiguedad(e), e.sugerencia, e.equivalenteAprobado ?? '', '', '', '', ''])), '',
    '## Equivalencias posibles', '',
    'Pares que comparten palabras. Es más amplio que la revisión por nombre normalizado, así que trae falsos positivos: cuando una de las dos es un producto y no un proveedor, hay que mantenerlas separadas.', '',
    '| Nombre | Estado | Otro nombre | Estado | Evidencia | Importe CLP | Decisión | Canónico | Revisor |',
    '| --- | --- | --- | --- | --- | ---: | --- | --- | --- |',
    ...equivalenciasPosibles.map(p => fila([p.a, p.estadoA, p.b, p.estadoB, p.evidencia,
      clp.format(p.monto), '', '', ''])), '',
    '## Avisos sobre el catálogo cargado', '',
    aprobadosParecidos.length
      ? ['Estas entradas se aprobaron por separado y conviene revisar si son la misma entidad.', '',
        '| Entrada | Otra entrada | Evidencia | Decisión | Revisor |',
        '| --- | --- | --- | --- | --- |',
        ...aprobadosParecidos.map(p => fila([p.a, p.b, p.evidencia, '', ''])), ''].join('\n')
      : 'No hay entradas aprobadas que se parezcan entre sí.\n',
    sinInventario.length
      ? ['Estas entradas están aprobadas en staging y el inventario no las respalda. Revisar antes de promoverlas: acá aparecen las variantes de QA.', '',
        ...sinInventario.map(valor => `- ${cell(valor)}`), ''].join('\n')
      : 'Todas las entradas aprobadas tienen respaldo en el inventario.\n',
    '## Ya cargado', '',
    '| Nombre en el catálogo | Estado | Destino de la fusión | Facturas | Importe CLP | Sucursales |',
    '| --- | --- | --- | ---: | ---: | --- |',
    ...cargados.map(e => fila([e.nombre, 'aprobado', '', e.apariciones, clp.format(e.monto), e.origenes.join(', ')])),
    ...fusionados.map(e => fila([e.nombre, 'fusionado', e.destino, e.apariciones, clp.format(e.monto), e.origenes.join(', ')])), '',
  ].join('\n');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [filasPath, catalogoPath, outputDir] = process.argv.slice(2);
  if (!filasPath || !catalogoPath || !outputDir) {
    console.error('Uso: node scripts/pendientes-proveedores.mjs <filas.json> <catalogo.json> <directorio-privado-existente>');
    process.exitCode = 1;
  } else {
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
    const filas = JSON.parse(readFileSync(filasPath, 'utf8'));
    const { entradas } = JSON.parse(readFileSync(catalogoPath, 'utf8'));
    const result = pendientesProveedores(filas, entradas, { hoy });
    writeFileSync(join(outputDir, 'pendientes-proveedores.json'), JSON.stringify({ hoy, ...result }, null, 2), { mode: 0o600 });
    writeFileSync(join(outputDir, 'pendientes-proveedores.md'), documentoPendientes(result, { hoy }), { mode: 0o600 });
    console.log(JSON.stringify({ hoy, ...result.totales, cobertura: result.cobertura,
      aprobadosParecidos: result.aprobadosParecidos.length, sinInventario: result.sinInventario.length }, null, 2));
  }
}
