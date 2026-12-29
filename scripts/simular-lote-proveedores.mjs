import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function nombre(valor) {
  if (typeof valor !== 'string') throw new TypeError('El nombre debe ser texto.');
  const limpio = valor.trim().replace(/\s+/gu, ' ');
  if (!limpio || [...limpio].length > 240) throw new TypeError('Nombre de proveedor inválido.');
  return limpio;
}

const clave = valor => nombre(valor).toLowerCase();
const estados = new Set(['pendiente', 'aprobado', 'descartado']);

export function simularLoteProveedores(grupos, entradas) {
  if (!Array.isArray(grupos) || !Array.isArray(entradas)) throw new TypeError('Se requieren dos listas.');
  const catalogo = new Map();
  for (const entrada of entradas) {
    const key = clave(entrada.valor);
    if (catalogo.has(key) || !entrada.id || !estados.has(entrada.estado)) {
      throw new TypeError('El catálogo de referencia contiene una entrada inválida.');
    }
    catalogo.set(key, { ...entrada });
  }

  const destinos = new Map();
  const plan = grupos.map(({ canonico, variantes }) => {
    if (!Array.isArray(variantes)) throw new TypeError('Cada grupo requiere una lista de variantes.');
    canonico = nombre(canonico);
    const destinoKey = clave(canonico);
    const nombres = new Map([[destinoKey, canonico]]);
    for (const variante of variantes) {
      const key = clave(variante);
      if (!nombres.has(key)) nombres.set(key, nombre(variante));
    }
    return { canonico, destinoKey, nombres };
  });

  const conflictos = [];
  for (const { canonico, destinoKey, nombres } of plan) {
    const principal = catalogo.get(destinoKey);
    if (principal?.estado === 'descartado') conflictos.push({ valor: canonico, motivo: 'Canónico descartado' });
    for (const [key, valor] of nombres) {
      const previo = destinos.get(key);
      if (previo !== undefined && previo !== destinoKey) {
        conflictos.push({ valor, motivo: 'Más de un destino en el lote' });
      }
      destinos.set(key, destinoKey);
      const actual = catalogo.get(key);
      if (key === destinoKey || !actual || actual.estado === 'pendiente') continue;
      if (actual.estado === 'descartado' && principal && actual.fusionadoEn === principal.id) continue;
      conflictos.push({ valor, motivo: 'Variante resuelta previamente' });
    }
  }
  if (conflictos.length) return { operaciones: [], conflictos, catalogoSimulado: entradas };

  const operaciones = [];
  function existeOCrea(key, valor) {
    const actual = catalogo.get(key);
    if (actual) return actual;
    operaciones.push({ accion: 'crear', valor });
    const nuevo = { id: 'sim-' + (catalogo.size + 1), valor, estado: 'pendiente', fusionadoEn: null };
    catalogo.set(key, nuevo);
    return nuevo;
  }

  for (const { canonico, destinoKey, nombres } of plan) {
    const principal = existeOCrea(destinoKey, canonico);
    if (principal.estado === 'pendiente') {
      operaciones.push({ accion: 'aprobar', valor: principal.valor });
      principal.estado = 'aprobado';
    }
    for (const [key, valor] of nombres) {
      if (key === destinoKey) continue;
      const variante = existeOCrea(key, valor);
      if (variante.estado === 'descartado') continue;
      operaciones.push({ accion: 'fusionar', valor: variante.valor, destino: principal.valor });
      variante.estado = 'descartado';
      variante.fusionadoEn = principal.id;
    }
  }
  return { operaciones, conflictos, catalogoSimulado: [...catalogo.values()] };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [lote, snapshot] = process.argv.slice(2);
  if (!lote || !snapshot) {
    console.error('Uso: node scripts/simular-lote-proveedores.mjs <lote-confirmado.json> <catalogo-staging.json>');
    process.exitCode = 1;
  } else {
    const { grupos } = JSON.parse(readFileSync(lote, 'utf8'));
    const { entradas } = JSON.parse(readFileSync(snapshot, 'utf8'));
    const { operaciones, conflictos, catalogoSimulado } = simularLoteProveedores(grupos, entradas);
    const segundaPasada = simularLoteProveedores(grupos, catalogoSimulado);
    console.log(JSON.stringify({
      grupos: grupos.length, entradasIniciales: entradas.length, operaciones, conflictos,
      operacionesAlRepetir: segundaPasada.operaciones.length,
    }, null, 2));
    if (conflictos.length || segundaPasada.operaciones.length || segundaPasada.conflictos.length) {
      process.exitCode = 1;
    }
  }
}
