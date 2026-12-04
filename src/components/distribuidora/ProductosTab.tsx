'use client';
import type { ProductoDistribuidora } from '@/app/distribuidora/page';
export default function ProductosTab(_: {
  catalogo: ProductoDistribuidora[];
  ventas: Array<{ productId: string; nombre: string; unidades: number; ingresos: number }>;
  periodoLabel: string;
  loading: boolean;
}) {
  return null;
}
