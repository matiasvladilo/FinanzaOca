import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const DESTINOS = { LAREINA: 'la-reina', PV: 'pv', PT: 'pt', BILBAO: 'bilbao', PRODUCCION: 'produccion', GASTOINDIRECTO: 'indirecto' };
const MAX_CATEGORIA = 120;
const ENCABEZADOS_REQUERIDOS = ['categoria', 'monto', 'mes', 'año'];
const VARIABLES_REQUERIDAS = ['SHEET_GASTO_FIJO_ID', 'GOOGLE_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_PRIVATE_KEY'];

const normalizar = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').trim();
const sinFormato = (valor) => String(valor ?? '').replace(/[$.\s]/g, '');

/** "$1.208.100" → 1208100. Solo enteros positivos: CLP no lleva decimales. */
export function parseMontoPlanilla(valor) {
  const limpio = sinFormato(valor);
  if (!/^\d{1,16}$/.test(limpio)) return null;
  const n = Number(limpio);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Un monto crudo que no está vacío ni es cero. Si esa fila se excluye, hay plata que no llega. */
export function montoConValor(valor) {
  const limpio = sinFormato(valor);
  return limpio !== '' && !/^0+$/.test(limpio);
}

/**
 * Sin un encabezado, toda la pestaña se leería vacía y el cuadre cerraría 0 = 0:
 * se informa como fallo. Una pestaña sin ninguna fila solo se avisa.
 */
export function revisarPestanas(pestanas) {
  const vacias = [];
  const faltantes = [];
  for (const pestana of Object.keys(DESTINOS)) {
    const raw = pestanas[pestana] ?? [];
    if (!raw.length) { vacias.push(pestana); continue; }
    if (!raw.slice(1).some((row) => row.some((c) => String(c ?? '').trim()))) continue;
    const h = raw[0].map(normalizar);
    for (const encabezado of ENCABEZADOS_REQUERIDOS) {
      if (!h.includes(normalizar(encabezado))) faltantes.push({ pestana, encabezado });
    }
  }
  return { vacias, faltantes };
}

export function filasDesdePestanas(pestanas) {
  const filas = [];
  const excluidas = [];
  const ocurrencias = new Map();
  for (const [pestana, destino] of Object.entries(DESTINOS)) {
    const raw = pestanas[pestana] ?? [];
    if (!raw.length) continue;
    const h = raw[0].map(normalizar);
    const idx = { cat: h.indexOf('categoria'), monto: h.indexOf('monto'), mes: h.indexOf('mes'), anio: h.findIndex((x) => x === 'ano') };
    raw.slice(1).forEach((row, i) => {
      const fila = i + 2; // número de fila en la planilla (1 = encabezado)
      if (row.every((c) => !String(c ?? '').trim())) return;
      const categoria = String(row[idx.cat] ?? '').replace(/\s+/g, ' ').trim();
      const monto = parseMontoPlanilla(row[idx.monto]);
      const mes = Number(row[idx.mes]);
      const anio = Number(row[idx.anio]);
      const crudo = {
        categoria: String(row[idx.cat] ?? ''), monto: String(row[idx.monto] ?? ''),
        mes: String(row[idx.mes] ?? ''), anio: String(row[idx.anio] ?? ''),
      };
      const motivo = !categoria ? 'categoría vacía'
        : [...categoria].length > MAX_CATEGORIA ? `categoría mayor a ${MAX_CATEGORIA} caracteres`
        : monto === null ? 'monto inválido'
        : !(mes >= 1 && mes <= 12) || !(anio >= 2020 && anio <= 2100) ? 'mes o año inválido' : null;
      if (motivo) {
        excluidas.push({ pestana, fila, motivo, crudo, peligrosa: montoConValor(crudo.monto) });
        return;
      }
      // Clave por contenido: sobrevive a insertar o reordenar filas en la planilla.
      // El número n distingue filas idénticas (misma pestaña, periodo, categoría y monto).
      const base = `${pestana}|${anio}-${mes}|${categoria.toLowerCase()}|${monto}`;
      const n = (ocurrencias.get(base) ?? 0) + 1;
      ocurrencias.set(base, n);
      filas.push({ destino, categoria, monto, anio, mes, clave: `${base}|${n}` });
    });
  }
  return { filas, excluidas };
}

/** Totales por destino y mes: la planilla cruda contra lo que se va a insertar. */
export function cuadre(pestanas, filas) {
  const planilla = new Map();
  for (const [pestana, destino] of Object.entries(DESTINOS)) {
    const raw = pestanas[pestana] ?? [];
    if (!raw.length) continue;
    const h = raw[0].map(normalizar);
    const im = h.indexOf('monto'); const ime = h.indexOf('mes'); const ia = h.findIndex((x) => x === 'ano');
    for (const row of raw.slice(1)) {
      const mes = Number(row[ime]); const anio = Number(row[ia]);
      if (!(mes >= 1 && mes <= 12) || !anio) continue;
      const k = `${destino}|${anio}-${String(mes).padStart(2, '0')}`;
      planilla.set(k, (planilla.get(k) ?? 0) + (parseMontoPlanilla(row[im]) ?? 0));
    }
  }
  const importar = new Map();
  for (const f of filas) {
    const k = `${f.destino}|${f.anio}-${String(f.mes).padStart(2, '0')}`;
    importar.set(k, (importar.get(k) ?? 0) + f.monto);
  }
  return [...new Set([...planilla.keys(), ...importar.keys()])].sort().map((k) => {
    const [destino, periodo] = k.split('|');
    const p = planilla.get(k) ?? 0; const i = importar.get(k) ?? 0;
    return { destino, periodo, planilla: p, importar: i, ok: p === i };
  });
}

/** Total a importar por destino, año y mes: lo que la base debe tener tras la importación. */
function totalesPorPeriodo(filas) {
  const totales = new Map();
  for (const f of filas) {
    const k = `${f.destino}|${f.anio}|${f.mes}`;
    totales.set(k, (totales.get(k) ?? 0) + f.monto);
  }
  return [...totales].sort().map(([k, monto]) => {
    const [destino, anio, mes] = k.split('|');
    return { destino, anio: Number(anio), mes: Number(mes), monto };
  });
}

/**
 * SQL de una sola transacción: importa y, después, verifica dentro de la misma
 * transacción que ningún destino y mes importado tenga ya gastos cargados en el
 * módulo, y que los importados por destino y mes sumen lo esperado. Si algo de
 * eso falla, el RAISE aborta todo y no queda nada escrito.
 */
export function sqlImportacion(filas) {
  const json = JSON.stringify(filas).replace(/'/g, "''");
  const esperado = JSON.stringify(totalesPorPeriodo(filas)).replace(/'/g, "''");
  return `BEGIN;
SELECT gestion_locales_private.gastos_fijos_importar('${json}'::jsonb, 'importacion-planilla');
DO $cuadre$
DECLARE
  totales_esperados jsonb := '${esperado}'::jsonb;
  diferencias integer;
  conflicto text;
BEGIN
  SELECT g.destino || ' ' || g.anio || '-' || lpad(g.mes::text, 2, '0') INTO conflicto
  FROM jsonb_array_elements(totales_esperados) AS x
  JOIN public.gestion_locales_gastos_fijos g
    ON g.destino = x ->> 'destino' AND g.anio = (x ->> 'anio')::integer AND g.mes = (x ->> 'mes')::integer
  WHERE g.origen = 'modulo'
  ORDER BY g.anio, g.mes, g.destino
  LIMIT 1;
  IF conflicto IS NOT NULL THEN
    RAISE EXCEPTION 'importación de gastos fijos rechazada: % ya tiene gastos cargados en el módulo; se revierte la importación', conflicto;
  END IF;
  SELECT count(*) INTO diferencias
  FROM (
    WITH esperados AS (
      SELECT x ->> 'destino' AS destino, (x ->> 'anio')::integer AS anio, (x ->> 'mes')::integer AS mes, (x ->> 'monto')::bigint AS monto
      FROM jsonb_array_elements(totales_esperados) AS x
    ), reales AS (
      SELECT destino, anio, mes, sum(monto)::bigint AS monto
      FROM public.gestion_locales_gastos_fijos
      WHERE origen = 'importacion'
      GROUP BY destino, anio, mes
    )
    SELECT 1
    FROM esperados e
    FULL JOIN reales r ON r.destino = e.destino AND r.anio = e.anio AND r.mes = e.mes
    WHERE COALESCE(e.monto, 0) <> COALESCE(r.monto, 0)
  ) AS diff;
  IF diferencias > 0 THEN
    RAISE EXCEPTION 'cuadre de gastos fijos fallido: % periodos no coinciden; se revierte la importación', diferencias;
  END IF;
END
$cuadre$;
COMMIT;
`;
}

/** Resuelve enlaces simbólicos del directorio aunque todavía no exista. */
function dirReal(dir) {
  let existente = resolve(dir);
  const resto = [];
  while (!existsSync(existente)) {
    const padre = dirname(existente);
    if (padre === existente) break;
    resto.unshift(basename(existente));
    existente = padre;
  }
  return join(realpathSync(existente), ...resto);
}

/**
 * La salida (con sueldos) no puede quedar dentro del repositorio ni dentro de
 * ningún checkout de git: un worktree tiene un `.git` como archivo, y el
 * checkout principal lo tiene como directorio. Se mira la ruta real, así que
 * los enlaces simbólicos no sirven para escapar.
 */
export function rutaPermitida(ruta, repo) {
  const padre = dirReal(dirname(resolve(ruta)));
  const salida = join(padre, basename(ruta));
  const rel = relative(dirReal(resolve(repo)), salida);
  const dentroDelRepo = !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`);
  if (dentroDelRepo) return false;
  for (let dir = padre; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return false;
    if (dirname(dir) === dir) break;
  }
  return true;
}

async function ejecutar(repo) {
  const i = process.argv.indexOf('--salida');
  const salida = i > 0 ? process.argv[i + 1] : undefined;
  if (!salida || !rutaPermitida(salida, repo)) {
    console.error('Uso: node --env-file=.env.local scripts/importar-gastos-fijos.mjs --salida <ruta fuera del repositorio y de cualquier checkout de git>');
    process.exitCode = 1;
    return;
  }
  const faltantes = VARIABLES_REQUERIDAS.filter((v) => !process.env[v]);
  if (faltantes.length) {
    console.error(`Falta la variable de entorno: ${faltantes.join(', ')}. Revisa .env.local.`);
    process.exitCode = 1;
    return;
  }
  const { google } = await import('googleapis');
  const auth = new google.auth.GoogleAuth({
    credentials: { client_email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL, private_key: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n') },
    scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
  });
  const sheets = google.sheets({ version: 'v4', auth });
  const { data } = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: process.env.SHEET_GASTO_FIJO_ID, ranges: Object.keys(DESTINOS).map((t) => `${t}!A1:ZZ`),
  });
  const pestanas = Object.fromEntries(Object.keys(DESTINOS).map((t, n) => [t, data.valueRanges?.[n]?.values ?? []]));
  process.exitCode = procesar(pestanas, salida, process.argv.includes('--aceptar-excluidas'));
}

/** Revisa lo leído y, si todo cierra, escribe el SQL. Devuelve el código de salida. */
export function procesar(pestanas, salida, aceptarExcluidas) {
  const { vacias, faltantes } = revisarPestanas(pestanas);
  for (const pestana of vacias) console.log(`${pestana}: pestaña vacía.`);
  if (faltantes.length) {
    for (const { pestana, encabezado } of faltantes) {
      console.error(`La pestaña ${pestana} tiene datos pero le falta el encabezado "${encabezado.toUpperCase()}".`);
    }
    console.error('No se escribió nada; corrige la planilla.');
    return 1;
  }
  const { filas, excluidas } = filasDesdePestanas(pestanas);
  const tabla = cuadre(pestanas, filas);
  console.table(tabla);
  if (excluidas.length) {
    console.table(excluidas.map(({ pestana, fila, motivo, crudo, peligrosa }) => ({ pestana, fila, motivo, ...crudo, peligrosa })));
  }
  const perdidas = excluidas.filter((e) => e.peligrosa);
  if (perdidas.length) {
    console.error(`${perdidas.length} fila(s) con monto que no se importarían. No se escribió nada; corrige la planilla.`);
    return 1;
  }
  if (tabla.some((c) => !c.ok) || (excluidas.length && !aceptarExcluidas)) {
    console.error('El cuadre no cierra o hay filas excluidas sin monto. No se escribió nada. Revisa la tabla; usa --aceptar-excluidas solo si el responsable lo aprobó.');
    return 1;
  }
  writeFileSync(salida, sqlImportacion(filas), { mode: 0o600, flag: 'wx' });
  console.log(`${filas.length} filas listas en ${salida}. Ejecútalo como dueño de la migración en el proyecto destino.`);
  return 0;
}

async function main() {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  try {
    await ejecutar(repo);
  } catch (error) {
    const mensaje = error?.code === 'EEXIST' ? 'el archivo de salida ya existe; no se sobrescribe' : String(error?.message ?? error).split('\n')[0];
    console.error(`Error: ${mensaje}`);
    process.exitCode = 1;
  }
}

if (process.argv[1]?.endsWith('importar-gastos-fijos.mjs')) await main();
