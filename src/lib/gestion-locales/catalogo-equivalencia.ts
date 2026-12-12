import type { CatalogoEntrada } from './catalogo-contract';

/**
 * Clave más laxa que la del índice único: además de mayúsculas y espacios,
 * ignora las tildes y la s del plural.
 *
 * No puede vivir en el índice único. Las variantes fusionadas conviven a
 * propósito con su canónica —son lo que le dice al selector que esa grafía
 * apunta a la otra, y lo que guarda el historial de la decisión—, así que un
 * índice con esta clave rechazaría justamente las filas que registran las
 * fusiones. Por eso la protección se aplica al crear.
 */
export function claveAproximada(valor: string) {
  const base = String(valor ?? '')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
  // Solo la s final. Quitar también la terminación «es» convertiría
  // «vertientes» en «vertient» y dejaría de emparejarla con «vertiente»,
  // que es el caso que esto tiene que cubrir.
  const singular = base.replace(/s$/u, '');
  return singular.length >= 2 ? singular : base;
}

/**
 * La entrada que el selector ya ofrece para un valor equivalente, o null si
 * el nombre es realmente nuevo. Una variante fusionada resuelve a su destino:
 * quien escribe «Producciónes» tiene que terminar en `Produccion`, no en la
 * variante descartada. Una descartada sin destino no propone nada, porque ya
 * se decidió que ese valor no va.
 */
export function buscarEquivalente(
  entradas: readonly CatalogoEntrada[],
  valor: string,
): CatalogoEntrada | null {
  const clave = claveAproximada(valor);
  if (!clave) return null;
  const coincide = entradas.find((entrada) => claveAproximada(entrada.valor) === clave);
  if (!coincide) return null;
  if (coincide.estado !== 'descartado') return coincide;
  if (!coincide.fusionadoEn) return null;
  return entradas.find((entrada) => entrada.id === coincide.fusionadoEn) ?? null;
}
