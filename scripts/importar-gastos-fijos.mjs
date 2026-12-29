import { writeFileSync } from 'node:fs';
import { relative, resolve, isAbsolute } from 'node:path';

const DESTINOS = { LAREINA: 'la-reina', PV: 'pv', PT: 'pt', BILBAO: 'bilbao', PRODUCCION: 'produccion', GASTOINDIRECTO: 'indirecto' };

const normalizar = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').trim();

/** "$1.208.100" → 1208100. Solo enteros positivos: CLP no lleva decimales. */
export function parseMontoPlanilla(valor) {
  const limpio = String(valor ?? '').replace(/[$.\s]/g, '');
  if (!/^\d{1,16}$/.test(limpio)) return null;
  const n = Number(limpio);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function filasDesdePestanas(pestanas) {
  const filas = [];
  const excluidas = [];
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
      const motivo = !categoria ? 'categoría vacía' : monto === null ? 'monto inválido'
        : !(mes >= 1 && mes <= 12) || !(anio >= 2020 && anio <= 2100) ? 'mes o año inválido' : null;
      if (motivo) excluidas.push({ pestana, fila, motivo });
      else filas.push({ destino, categoria, monto, anio, mes, clave: `${pestana}:${fila}` });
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

export function sqlImportacion(filas) {
  const json = JSON.stringify(filas).replace(/'/g, "''");
  return `BEGIN;\nSELECT gestion_locales_private.gastos_fijos_importar('${json}'::jsonb, 'importacion-planilla');\nCOMMIT;\n`;
}

export function rutaPermitida(ruta, repo) {
  const rel = relative(resolve(repo), resolve(ruta));
  return rel.startsWith('..') || isAbsolute(rel);
}

async function main() {
  const i = process.argv.indexOf('--salida');
  const salida = i > 0 ? process.argv[i + 1] : undefined;
  const repo = resolve(new URL('..', import.meta.url).pathname);
  if (!salida || !rutaPermitida(salida, repo)) {
    console.error('Uso: node --env-file=.env.local scripts/importar-gastos-fijos.mjs --salida <ruta fuera del repositorio>');
    process.exitCode = 1;
    return;
  }
  const { google } = await import('googleapis');
  const auth = new google.auth.GoogleAuth({
    credentials: { client_email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL, private_key: process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n') },
    scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
  });
  const sheets = google.sheets({ version: 'v4', auth });
  const { data } = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: process.env.SHEET_GASTO_FIJO_ID, ranges: Object.keys(DESTINOS).map((t) => `${t}!A1:ZZ`),
  });
  const pestanas = Object.fromEntries(Object.keys(DESTINOS).map((t, n) => [t, data.valueRanges?.[n]?.values ?? []]));
  const { filas, excluidas } = filasDesdePestanas(pestanas);
  const tabla = cuadre(pestanas, filas);
  console.table(tabla);
  if (excluidas.length) console.table(excluidas);
  if (tabla.some((c) => !c.ok) || (excluidas.length && !process.argv.includes('--aceptar-excluidas'))) {
    console.error('El cuadre no cierra o hay filas excluidas. No se escribió nada. Revisa la tabla; usa --aceptar-excluidas solo si el responsable lo aprobó.');
    process.exitCode = 1;
    return;
  }
  writeFileSync(salida, sqlImportacion(filas), { mode: 0o600 });
  console.log(`${filas.length} filas listas en ${salida}. Ejecútalo como dueño de la migración en el proyecto destino.`);
}

if (process.argv[1]?.endsWith('importar-gastos-fijos.mjs')) await main();
