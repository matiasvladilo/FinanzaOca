'use client';

import { useMemo, useState } from 'react';
import { Search, AlertTriangle } from 'lucide-react';
import type { ProductoDistribuidora } from '@/app/distribuidora/page';

const fmtFull = (v: number) => `$${Math.round(v).toLocaleString('es-CL')}`;
const fmtNum = (v: number) => v.toLocaleString('es-CL', { maximumFractionDigits: 1 });

/** Minúsculas y sin tildes, para que "limon" encuentre "Limón". */
function normalizar(s: string) {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

export default function ProductosTab({
  catalogo, ventas, periodoLabel, loading,
}: {
  catalogo: ProductoDistribuidora[];
  ventas: Array<{ productId: string; nombre: string; unidades: number; ingresos: number }>;
  periodoLabel: string;
  loading: boolean;
}) {
  const [busqueda, setBusqueda] = useState('');

  /**
   * Venta de productos que NO tienen fila en esta tabla.
   *
   * El catálogo filtra `archived_at is null`; la venta no filtra nada, porque
   * la venta ocurrió — archivar un producto después no la borra. Resultado: la
   * columna Ingresos suma menos que el KPI "Venta a los locales" y, sin esta
   * nota, nada lo explicaba (en noviembre: 4 productos archivados, $43.105).
   *
   * No se tocan ni el KPI ni el catálogo: solo se dice en voz alta cuánto de
   * la diferencia es esto. Se calcula sobre la venta completa del período, no
   * sobre lo que haya filtrado la búsqueda.
   */
  const fueraDeCatalogo = useMemo(() => {
    const enCatalogo = new Set(catalogo.map(p => p.id));
    const huerfanas = ventas.filter(v => !enCatalogo.has(v.productId));
    return {
      productos: huerfanas.length,
      ingresos: huerfanas.reduce((s, v) => s + v.ingresos, 0),
    };
  }, [catalogo, ventas]);

  const filas = useMemo(() => {
    const ventaPorId = new Map(ventas.map(v => [v.productId, v]));
    const q = normalizar(busqueda.trim());
    return catalogo
      .filter(p => !q || normalizar(p.nombre).includes(q) || normalizar(p.sku ?? '').includes(q))
      .map(p => {
        const v = ventaPorId.get(p.id);
        return {
          ...p,
          unidadesVendidas: v?.unidades ?? 0,
          ingresos: v?.ingresos ?? 0,
          // Margen contra el costo del último lote. Distribuidora traspasa a
          // costo, así que lo esperable es cerca de cero; un valor grande
          // marca o un precio desactualizado o un lote mal costeado.
          margen: p.costoUnitario !== null && p.costoUnitario > 0
            ? ((p.precioVenta - p.costoUnitario) / p.costoUnitario) * 100
            : null,
        };
      })
      .sort((a, b) => b.ingresos - a.ingresos);
  }, [catalogo, ventas, busqueda]);

  if (loading) {
    return <div className="h-96 rounded-2xl animate-pulse" style={{ background: 'var(--border)' }} />;
  }

  return (
    <div className="rounded-2xl border p-5" style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <div>
          <h2 className="text-[14px] font-semibold" style={{ color: 'var(--text)' }}>
            Catálogo · {catalogo.length} productos
          </h2>
          <p className="text-[11px]" style={{ color: 'var(--text-3)' }}>
            Stock de ahora · ventas de {periodoLabel}
          </p>
          {fueraDeCatalogo.productos > 0 && (
            <p className="text-[11px] mt-1 flex items-start gap-1.5" style={{ color: 'var(--text-3)' }}>
              <AlertTriangle className="w-3.5 h-3.5 mt-px flex-shrink-0" />
              <span>
                Además, {fueraDeCatalogo.productos}{' '}
                {fueraDeCatalogo.productos === 1 ? 'producto' : 'productos'} con{' '}
                {fmtFull(fueraDeCatalogo.ingresos)} de venta en el período ya no{' '}
                {fueraDeCatalogo.productos === 1 ? 'está' : 'están'} en el catálogo
                (archivados), así que no{' '}
                {fueraDeCatalogo.productos === 1 ? 'tiene' : 'tienen'} fila acá. La venta
                ocurrió y sigue contada en el KPI: por eso la columna Ingresos suma menos.
              </span>
            </p>
          )}
        </div>
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-3)' }} />
          <input
            value={busqueda}
            onChange={e => setBusqueda(e.target.value)}
            placeholder="Buscar producto o SKU"
            className="pl-8 pr-3 py-1.5 rounded-lg text-[13px] border w-full sm:w-64"
            style={{ background: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' }}
          />
        </div>
      </div>

      {filas.length === 0 ? (
        <p className="text-center py-10 text-[13px]" style={{ color: 'var(--text-3)' }}>
          Sin productos para esta búsqueda
        </p>
      ) : (
        <div className="overflow-x-auto -mx-5 px-5">
          <table className="w-full text-[12px] min-w-[680px]">
            <thead>
              <tr className="uppercase text-[10px] tracking-wider border-b"
                style={{ color: 'var(--text-3)', borderColor: 'var(--border)' }}>
                <th className="text-left pb-2 font-semibold">Producto</th>
                <th className="text-right pb-2 font-semibold">Stock</th>
                <th className="text-right pb-2 font-semibold">Costo</th>
                <th className="text-right pb-2 font-semibold">Precio venta</th>
                <th className="text-right pb-2 font-semibold">Margen</th>
                <th className="text-right pb-2 font-semibold">Vendido</th>
                <th className="text-right pb-2 font-semibold">Ingresos</th>
              </tr>
            </thead>
            <tbody>
              {filas.map(p => (
                <tr key={p.id} className="border-b last:border-0" style={{ borderColor: 'var(--border)' }}>
                  <td className="py-2 pr-3" style={{ color: 'var(--text)' }}>
                    {p.nombre}
                    {p.sku && <span className="ml-2 text-[10px]" style={{ color: 'var(--text-3)' }}>{p.sku}</span>}
                  </td>
                  <td className="py-2 text-right" style={{ color: 'var(--text-2)' }}>{fmtNum(p.stock)}</td>
                  <td className="py-2 text-right" style={{ color: 'var(--text-2)' }}>
                    {p.costoUnitario !== null ? fmtFull(p.costoUnitario) : '—'}
                  </td>
                  <td className="py-2 text-right" style={{ color: 'var(--text-2)' }}>{fmtFull(p.precioVenta)}</td>
                  <td className="py-2 text-right" style={{ color: 'var(--text-2)' }}>
                    {p.margen !== null ? `${p.margen.toFixed(1)}%` : '—'}
                  </td>
                  <td className="py-2 text-right" style={{ color: 'var(--text-2)' }}>{fmtNum(p.unidadesVendidas)}</td>
                  <td className="py-2 text-right font-semibold" style={{ color: 'var(--text)' }}>
                    {p.ingresos > 0 ? fmtFull(p.ingresos) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
