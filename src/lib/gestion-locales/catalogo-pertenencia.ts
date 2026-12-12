import type { CatalogoEntrada } from './catalogo-contract';
import { claveAproximada } from './catalogo-equivalencia';

/**
 * Los productos que corresponden al tipo de merma elegido.
 *
 * Un producto sin tipo asignado se ofrece siempre: la pertenencia se va
 * completando y mientras tanto nada puede quedar inalcanzable. Por la misma
 * razón, un tipo que no está en el catálogo —alguien escribiendo uno nuevo—
 * no filtra nada en vez de dejar el campo vacío.
 */
export function productosDelTipo(
  productos: readonly CatalogoEntrada[],
  tipos: readonly CatalogoEntrada[],
  valorTipo: string,
): CatalogoEntrada[] {
  const buscado = claveAproximada(valorTipo);
  if (!buscado) return [...productos];
  const tipo = tipos.find((entrada) => claveAproximada(entrada.valor) === buscado);
  if (!tipo) return [...productos];
  return productos.filter((producto) => !producto.perteneceA || producto.perteneceA === tipo.id);
}
