'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, PackageCheck } from 'lucide-react';
import type { ProductoDistribuidora } from '@/app/distribuidora/page';
import { DIAS_COBERTURA_DEFAULT, calcularReposicion } from '@/lib/data/reposicion';

const fmtFull = (v: number) => `$${Math.round(v).toLocaleString('es-CL')}`;
const fmtNum = (v: number) =>
  v.toLocaleString('es-CL', { maximumFractionDigits: 1 });

// Renderiza stock saneable: alerta si es negativo, guion si es NaN.
// Un stock negativo es un problema de datos que el encargado debe ver.
const fmtStock = (stock: number) => {
  if (!Number.isFinite(stock)) return '—';
  if (stock < 0) return `⚠️ ${fmtNum(stock)}`;
  return fmtNum(stock);
};

interface Fila {
  id: string;
  nombre: string;
  stock: number;
  velocidad: number;
  diasRestantes: number | null;
  sugerido: number;
  proveedor: string | null;
  precioCompra: number | null;
  costoLinea: number | null;
}

/**
 * Una fila con velocidad de venta: `diasRestantes` ya no es null.
 *
 * El type guard existe para que el compilador sepa lo que el código ya
 * garantiza — `aPedir` se arma filtrando las filas sin proyección —, en vez de
 * taparlo con `!` en cada uso. `filas.filter(tieneMovimiento)` devuelve
 * `FilaConMovimiento[]`, así que ordenar y comparar por `diasRestantes` no
 * necesita ningún chequeo extra.
 */
type FilaConMovimiento = Fila & { diasRestantes: number };
const tieneMovimiento = (f: Fila): f is FilaConMovimiento => f.diasRestantes !== null;

/**
 * Aplica el filtro de proveedor. Genérico para que lo usen por igual las dos
 * secciones ("Qué pedir" y "Sin movimiento") sin perder el estrechamiento de
 * `FilaConMovimiento` en la primera.
 */
function filtrarPorProveedor<T extends { proveedor: string | null }>(filas: T[], filtro: string): T[] {
  if (filtro === 'todos') return filas;
  if (filtro === 'sin-proveedor') return filas.filter(f => !f.proveedor);
  return filas.filter(f => f.proveedor === filtro);
}

export default function ReposicionTab({
  catalogo, velocidad, ventanaDias, loading,
}: {
  catalogo: ProductoDistribuidora[];
  velocidad: Record<string, number>;
  ventanaDias: number;
  loading: boolean;
}) {
  const [diasCobertura, setDiasCobertura] = useState(DIAS_COBERTURA_DEFAULT);
  const [proveedorFiltro, setProveedorFiltro] = useState('todos');

  const { aPedir, sinMovimiento, proveedores } = useMemo(() => {
    // Solo productos que se reponen: los de stock ilimitado o sin seguimiento
    // no tienen nada que pedir (ver trackStock en el API).
    const elegibles = catalogo.filter(p => p.trackStock);

    const filas: Fila[] = elegibles.map(p => {
      const v = velocidad[p.id] ?? 0;
      const { diasRestantes, sugerido } = calcularReposicion(p.stock, v, diasCobertura);
      return {
        id: p.id,
        nombre: p.nombre,
        stock: p.stock,
        velocidad: v,
        diasRestantes,
        sugerido,
        proveedor: p.proveedor,
        precioCompra: p.precioCompra,
        costoLinea: p.precioCompra !== null ? sugerido * p.precioCompra : null,
      };
    });

    const conMovimiento = filas.filter(tieneMovimiento);
    const sin = filas.filter(f => !tieneMovimiento(f));

    return {
      // Orden por urgencia: primero lo que se acaba antes.
      aPedir: conMovimiento.sort((a, b) => a.diasRestantes - b.diasRestantes),
      sinMovimiento: sin.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      // Proveedores de CUALQUIER producto elegible, no solo de los que tienen
      // movimiento: ahora que "Sin movimiento" también respeta el filtro, un
      // proveedor que solo tiene productos quietos igual da una vista útil, y
      // antes no se podía ni elegir.
      proveedores: [...new Set(filas.map(f => f.proveedor).filter((x): x is string => !!x))].sort(),
    };
  }, [catalogo, velocidad, diasCobertura]);

  // El filtro de proveedor se aplica a las DOS secciones. Antes solo filtraba
  // "Qué pedir": elegías un proveedor y abajo seguías viendo los productos sin
  // movimiento de todos.
  const visibles       = filtrarPorProveedor(aPedir, proveedorFiltro);
  const sinMovVisibles = filtrarPorProveedor(sinMovimiento, proveedorFiltro);

  const conSugerido = visibles.filter(f => f.sugerido > 0);
  const costoTotal  = conSugerido.reduce((s, f) => s + (f.costoLinea ?? 0), 0);
  const sinPrecio   = conSugerido.filter(f => f.costoLinea === null).length;

  if (loading) {
    return <div className="h-96 rounded-2xl animate-pulse" style={{ background: 'var(--border)' }} />;
  }

  return (
    <div className="space-y-4">
      {/* Controles */}
      <div className="rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-end gap-4"
        style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
        <div>
          <label className="block text-[11px] font-medium uppercase tracking-wide mb-1"
            style={{ color: 'var(--text-3)' }}>
            Días de cobertura
          </label>
          <input
            type="number" min={1} max={120} value={diasCobertura}
            onChange={e => setDiasCobertura(Math.max(1, Number(e.target.value) || 1))}
            className="w-24 px-3 py-1.5 rounded-lg text-[13px] border"
            style={{ background: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' }}
          />
        </div>
        <div className="flex-1">
          <label className="block text-[11px] font-medium uppercase tracking-wide mb-1"
            style={{ color: 'var(--text-3)' }}>
            Proveedor
          </label>
          <select
            value={proveedorFiltro}
            onChange={e => setProveedorFiltro(e.target.value)}
            className="w-full sm:w-64 px-3 py-1.5 rounded-lg text-[13px] border"
            style={{ background: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' }}
          >
            <option value="todos">Todos</option>
            <option value="sin-proveedor">Sin proveedor cargado</option>
            {proveedores.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        <p className="text-[11px] sm:text-right" style={{ color: 'var(--text-3)' }}>
          Stock de ahora y velocidad de los últimos {ventanaDias} días.<br />
          No responde al filtro de período de arriba.
        </p>
      </div>

      {/* Resumen del pedido */}
      <div className="rounded-2xl border p-4 flex flex-wrap items-center gap-x-8 gap-y-2"
        style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
        <div>
          <p className="text-[11px] uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>A pedir</p>
          <p className="text-xl font-bold" style={{ color: 'var(--text)' }}>{conSugerido.length} productos</p>
        </div>
        <div>
          <p className="text-[11px] uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Costo estimado</p>
          <p className="text-xl font-bold" style={{ color: 'var(--text)' }}>{fmtFull(costoTotal)}</p>
        </div>
        {sinPrecio > 0 && (
          <p className="text-[12px] flex items-center gap-1.5" style={{ color: 'var(--text-3)' }}>
            <AlertTriangle className="w-3.5 h-3.5" />
            {sinPrecio} {sinPrecio === 1 ? 'producto queda' : 'productos quedan'} fuera del costo: sin precio de compra cargado
          </p>
        )}
      </div>

      {/* Tabla */}
      <div className="rounded-2xl border p-5" style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
        <h2 className="text-[14px] font-semibold mb-4" style={{ color: 'var(--text)' }}>
          Qué pedir
        </h2>
        {visibles.length === 0 ? (
          <p className="text-center py-10 text-[13px]" style={{ color: 'var(--text-3)' }}>
            Sin productos para este filtro
          </p>
        ) : (
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-[12px] min-w-[640px]">
              <thead>
                <tr className="uppercase text-[10px] tracking-wider border-b"
                  style={{ color: 'var(--text-3)', borderColor: 'var(--border)' }}>
                  <th className="text-left pb-2 font-semibold">Producto</th>
                  <th className="text-right pb-2 font-semibold">Stock</th>
                  <th className="text-right pb-2 font-semibold">Venta/día</th>
                  <th className="text-right pb-2 font-semibold">Días</th>
                  <th className="text-right pb-2 font-semibold">Pedir</th>
                  <th className="text-left pb-2 font-semibold pl-4">Proveedor</th>
                  <th className="text-right pb-2 font-semibold">Costo</th>
                </tr>
              </thead>
              <tbody>
                {visibles.map(f => {
                  const urgente = f.diasRestantes <= diasCobertura;
                  return (
                    <tr key={f.id} className="border-b last:border-0" style={{ borderColor: 'var(--border)' }}>
                      <td className="py-2 pr-3" style={{ color: 'var(--text)' }}>{f.nombre}</td>
                      <td className="py-2 text-right" style={{ color: 'var(--text-2)' }}>{fmtStock(f.stock)}</td>
                      <td className="py-2 text-right" style={{ color: 'var(--text-2)' }}>{fmtNum(f.velocidad)}</td>
                      <td className="py-2 text-right font-semibold"
                        style={{ color: urgente ? '#EF4444' : 'var(--text-2)' }}>
                        {fmtNum(f.diasRestantes)}
                      </td>
                      <td className="py-2 text-right font-bold" style={{ color: 'var(--text)' }}>
                        {f.sugerido > 0 ? fmtNum(f.sugerido) : '—'}
                      </td>
                      <td className="py-2 pl-4 truncate max-w-[180px]" style={{ color: 'var(--text-3)' }}>
                        {f.proveedor ?? '—'}
                      </td>
                      <td className="py-2 text-right" style={{ color: 'var(--text-2)' }}>
                        {f.costoLinea !== null && f.sugerido > 0 ? fmtFull(f.costoLinea) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Sin movimiento */}
      {sinMovVisibles.length > 0 && (
        <div className="rounded-2xl border p-5" style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
          <h2 className="text-[14px] font-semibold mb-1 flex items-center gap-2" style={{ color: 'var(--text)' }}>
            <PackageCheck className="w-4 h-4" />
            Sin movimiento ({sinMovVisibles.length})
          </h2>
          <p className="text-[11px] mb-3" style={{ color: 'var(--text-3)' }}>
            No se vendieron en los últimos {ventanaDias} días, así que no se les puede proyectar cobertura.
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px]" style={{ color: 'var(--text-2)' }}>
            {sinMovVisibles.map(f => (
              <span key={f.id}>{f.nombre} <span style={{ color: 'var(--text-3)' }}>({fmtNum(f.stock)})</span></span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
