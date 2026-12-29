import type { CatalogoEntrada } from './catalogo-contract';
import { claveAproximada } from './catalogo-equivalencia';

/**
 * Los productos que corresponden al tipo de merma elegido.
 *
 * Un producto sin tipo asignado se ofrece siempre: la pertenencia se va
 * completando y mientras tanto nada puede quedar inalcanzable. Por la misma
 * razón, un tipo que no está en el catálogo —alguien escribiendo uno nuevo—
 * no filtra nada en vez de dejar el campo vacío.
 *
 * Un tipo ya fusionado resuelve a su destino: quien escriba «Verdura» a mano
 * después de que se unificara en «Verdura/Fruta» tiene que ver la misma
 * lista, no una casi vacía.
 */
export function productosDelTipo(
  productos: readonly CatalogoEntrada[],
  tipos: readonly CatalogoEntrada[],
  valorTipo: string,
): CatalogoEntrada[] {
  const buscado = claveAproximada(valorTipo);
  if (!buscado) return [...productos];
  const coincide = tipos.find((entrada) => claveAproximada(entrada.valor) === buscado);
  if (!coincide) return [...productos];
  const tipo = coincide.estado === 'descartado'
    ? tipos.find((entrada) => entrada.id === coincide.fusionadoEn)
    : coincide;
  if (!tipo) return [...productos];
  return productos.filter((producto) => !producto.perteneceA || producto.perteneceA === tipo.id);
}
