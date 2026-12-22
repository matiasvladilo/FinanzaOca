'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, PackageCheck } from 'lucide-react';
import type { ProductoDistribuidora } from '@/app/distribuidora/page';
import {
  DIAS_COBERTURA_DEFAULT,
  SIN_PROVEEDOR,
  TODAS_LAS_CATEGORIAS,
  TODOS_LOS_PROVEEDORES,
  calcularReposicion,
  costoUnitarioMostrado,
  filtrarPorCategoriaYProveedor,
} from '@/lib/data/reposicion';
import { claveProveedor, type ProveedorPrecio } from '@/lib/data/proveedores';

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
  /** Lo que salió la última compra de este producto. null si nunca se compró. */
  ultimoCosto: number | null;
  categoria: string | null;
  proveedores: ProveedorPrecio[];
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

export default function ReposicionTab({
  catalogo, velocidad, ventanaDias, sinMatch, filasSinCodigo, filasSinProveedor, loading,
}: {
  catalogo: ProductoDistribuidora[];
  velocidad: Record<string, number>;
  ventanaDias: number;
  /** Filas de la planilla cuyo código no corresponde a ningún producto. */
  sinMatch: number;
  /** Filas con proveedor y SIN código: dato roto, se avisa como problema. */
  filasSinCodigo: number;
  /**
   * Filas con código y sin proveedor todavía. NO es un error: la planilla viene
   * pre-cargada con los 379 productos y el usuario completa de a uno.
   */
  filasSinProveedor: number;
  loading: boolean;
}) {
  const [diasCobertura, setDiasCobertura]   = useState(DIAS_COBERTURA_DEFAULT);
  const [categoriaFiltro, setCategoriaFiltro] = useState(TODAS_LAS_CATEGORIAS);
  const [proveedorFiltro, setProveedorFiltro] = useState(TODOS_LOS_PROVEEDORES);

  const { aPedir, sinMovimiento, categorias, proveedores } = useMemo(() => {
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
        // `ultimoCosto`, no `costoUnitario`: acá interesa cuánto salió la
        // última compra, no cuánto vale el stock en bodega. Los productos más
        // urgentes están en cero y por definición no tienen lote con saldo —
        // con `costoUnitario` las filas de arriba de la tabla salían todas
        // sin precio, que es justo donde hace falta.
        ultimoCosto: p.ultimoCosto,
        categoria: p.categoria,
        proveedores: p.proveedores,
      };
    });

    const conMovimiento = filas.filter(tieneMovimiento);
    const sin = filas.filter(f => !tieneMovimiento(f));

    return {
      // Orden por urgencia: primero lo que se acaba antes.
      aPedir: conMovimiento.sort((a, b) => a.diasRestantes - b.diasRestantes),
      sinMovimiento: sin.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      // Las opciones de los filtros salen de TODAS las filas elegibles, no de
      // las visibles: si salieran de las visibles, elegir un filtro vaciaría
      // el otro y no se podría volver atrás.
      categorias: [...new Set(filas.map(f => f.categoria).filter((c): c is string => !!c))]
        .sort((a, b) => a.localeCompare(b, 'es')),
      proveedores: [...new Set(filas.flatMap(f => f.proveedores.map(p => p.proveedor)))]
        .sort((a, b) => a.localeCompare(b, 'es')),
    };
  }, [catalogo, velocidad, diasCobertura]);

  // Si el proveedor elegido desaparece de la lista (se borró su fila de la
  // planilla y venció el caché), el `select` se dibujaría en "Todos" mientras
  // el estado sigue en el proveedor viejo: las dos secciones quedarían vacías
  // sin ninguna explicación. Se vuelve a "Todos" de verdad.
  useEffect(() => {
    if (proveedorFiltro === TODOS_LOS_PROVEEDORES || proveedorFiltro === SIN_PROVEEDOR) return;
    const clave = claveProveedor(proveedorFiltro);
    if (!proveedores.some(p => claveProveedor(p) === clave)) {
      setProveedorFiltro(TODOS_LOS_PROVEEDORES);
    }
  }, [proveedores, proveedorFiltro]);

  // Los filtros aplican a las DOS secciones: elegir un proveedor y seguir
  // viendo abajo los productos sin movimiento de todos sería desconcertante.
  const visibles       = filtrarPorCategoriaYProveedor(aPedir, categoriaFiltro, proveedorFiltro);
  const sinMovVisibles = filtrarPorCategoriaYProveedor(sinMovimiento, categoriaFiltro, proveedorFiltro);

  // UN SOLO recorrido que alimenta al resumen y a la tabla. Antes el costo por
  // línea se calculaba dos veces con el mismo código duplicado, y la garantía
  // de que "el total suma las mismas celdas que muestra la tabla" descansaba en
  // que nadie tocara una de las dos copias.
  //
  // Se resuelve acá y no en el useMemo de arriba porque depende del filtro de
  // proveedor: cambiar de proveedor cambia el precio de cada línea sin que
  // cambie el catálogo.
  const filasConCosto = visibles.map(f => {
    const { costo, etiqueta } = costoUnitarioMostrado(f.proveedores, f.ultimoCosto, proveedorFiltro);
    return {
      ...f,
      costoUnit: costo,
      etiquetaCosto: etiqueta,
      costoLinea: costo !== null ? f.sugerido * costo : null,
    };
  });

  // El resumen cuenta solo lo que de verdad hay que pedir; la tabla muestra
  // todo lo visible, incluidas las filas con sugerido 0.
  const conSugerido = filasConCosto.filter(f => f.sugerido > 0);
  const costoTotal = conSugerido.reduce((s, f) => s + (f.costoLinea ?? 0), 0);
  const sinCosto   = conSugerido.filter(f => f.costoLinea === null).length;

  // Por qué un producto queda fuera del costo depende del filtro, y decirlo mal
  // manda al usuario a buscar el problema donde no está: con un proveedor
  // elegido, el costo falta porque no se cargó SU precio en la planilla —a dos
  // columnas de donde estaba mirando—, no porque nunca se le haya comprado.
  const motivoSinCosto =
    proveedorFiltro === TODOS_LOS_PROVEEDORES || proveedorFiltro === SIN_PROVEEDOR
      ? 'nunca se registró una compra suya'
      : `no se cargó su precio para ${proveedorFiltro} en la planilla`;

  // El subtítulo del total tiene que decir de dónde sale la plata, y eso
  // cambia con el filtro de proveedor: con uno elegido es su precio; con
  // "sin proveedor" es lo único que hay, el último costo pagado; sin filtro
  // es una mezcla (el más barato cargado, o el último costo pagado para lo
  // que no tiene proveedor) que no conviene simplificar a una sola fuente.
  const subtituloCosto =
    proveedorFiltro === TODOS_LOS_PROVEEDORES
      ? 'al precio más barato cargado, o al último costo pagado si no hay proveedor cargado'
      : proveedorFiltro === SIN_PROVEEDOR
      ? 'al último costo pagado'
      : `al precio de ${proveedorFiltro}`;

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
        <div>
          <label className="block text-[11px] font-medium uppercase tracking-wide mb-1"
            style={{ color: 'var(--text-3)' }}>
            Categoría
          </label>
          <select
            value={categoriaFiltro}
            onChange={e => setCategoriaFiltro(e.target.value)}
            className="w-full sm:w-44 px-3 py-1.5 rounded-lg text-[13px] border"
            style={{ background: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' }}
          >
            <option value={TODAS_LAS_CATEGORIAS}>Todas</option>
            {categorias.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium uppercase tracking-wide mb-1"
            style={{ color: 'var(--text-3)' }}>
            Proveedor
          </label>
          <select
            value={proveedorFiltro}
            onChange={e => setProveedorFiltro(e.target.value)}
            className="w-full sm:w-48 px-3 py-1.5 rounded-lg text-[13px] border"
            style={{ background: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' }}
          >
            <option value={TODOS_LOS_PROVEEDORES}>Todos</option>
            <option value={SIN_PROVEEDOR}>Sin proveedor asignado</option>
            {proveedores.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>

        <p className="text-[11px] flex-1 sm:text-right" style={{ color: 'var(--text-3)' }}>
          Stock de ahora y velocidad de los últimos {ventanaDias} días.<br />
          No responde al filtro de período de arriba.
        </p>
      </div>

      {/* Problemas de datos: solo lo que de verdad está roto lleva el triángulo.
          Las filas que todavía no tienen proveedor se informan abajo, sin
          alarma: son el estado normal de la carga, no un error. */}
      {(sinMatch > 0 || filasSinCodigo > 0) && (
        <p className="text-[12px] flex items-center gap-1.5 px-1" style={{ color: 'var(--text-3)' }}>
          <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
          {sinMatch > 0 && (
            <span>
              {sinMatch} {sinMatch === 1 ? 'fila' : 'filas'} de la planilla de proveedores
              {sinMatch === 1 ? ' no coincide' : ' no coinciden'} con ningún producto.
            </span>
          )}
          {filasSinCodigo > 0 && (
            <span>
              {filasSinCodigo} {filasSinCodigo === 1 ? 'fila tiene' : 'filas tienen'} proveedor
              pero no código de producto.
            </span>
          )}
        </p>
      )}

      {filasSinProveedor > 0 && (
        <p className="text-[12px] px-1" style={{ color: 'var(--text-3)' }}>
          {filasSinProveedor} {filasSinProveedor === 1 ? 'fila' : 'filas'} de la planilla
          {filasSinProveedor === 1 ? ' espera' : ' esperan'} que se les cargue el proveedor.
        </p>
      )}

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
          <p className="text-[10px]" style={{ color: 'var(--text-3)' }}>{subtituloCosto}</p>
        </div>
        {sinCosto > 0 && (
          <p className="text-[12px] flex items-center gap-1.5" style={{ color: 'var(--text-3)' }}>
            <AlertTriangle className="w-3.5 h-3.5" />
            {sinCosto} {sinCosto === 1 ? 'producto queda' : 'productos quedan'} fuera del costo: {motivoSinCosto}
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
            Sin productos para estos filtros
          </p>
        ) : (
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-[12px] min-w-[600px]">
              <thead>
                <tr className="uppercase text-[10px] tracking-wider border-b"
                  style={{ color: 'var(--text-3)', borderColor: 'var(--border)' }}>
                  <th className="text-left pb-2 font-semibold">Producto</th>
                  <th className="text-right pb-2 font-semibold">Stock</th>
                  <th className="text-right pb-2 font-semibold">Venta/día</th>
                  <th className="text-right pb-2 font-semibold">Días</th>
                  <th className="text-right pb-2 font-semibold">Pedir</th>
                  <th className="text-right pb-2 font-semibold">Costo unit.</th>
                  <th className="text-right pb-2 font-semibold">Costo</th>
                </tr>
              </thead>
              <tbody>
                {/* `filasConCosto` y no `visibles`: el costo de cada línea
                    depende del proveedor elegido y se resuelve UNA sola vez,
                    arriba, en el mismo recorrido del que sale el total del
                    resumen — así la cifra de arriba suma exactamente estas
                    celdas y no una copia del cálculo que podría divergir.
                    Incluye también las filas con sugerido 0, para que la tabla
                    siga mostrando todo lo visible y no solo lo que se pide. */}
                {filasConCosto.map(f => {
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
                      <td className="py-2 text-right" style={{ color: 'var(--text-3)' }}>
                        {f.costoUnit !== null ? fmtFull(f.costoUnit) : '—'}
                        {f.etiquetaCosto && (
                          <span className="ml-1 text-[10px]" title="El más barato de los proveedores cargados">
                            {f.etiquetaCosto}
                          </span>
                        )}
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
