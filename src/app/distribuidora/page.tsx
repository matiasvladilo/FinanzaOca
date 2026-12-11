'use client';

import { useState, useEffect, useMemo, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Legend,
} from 'recharts';
import { Truck, TrendingUp, ShoppingCart, Boxes, Scale, AlertTriangle } from 'lucide-react';
import { MesPicker, defaultMesRange, mesKeyToLabel } from '@/components/ui/MesPicker';
import { esMesActualChile, modoGastosEfectivo } from '@/lib/date-utils';
import ReposicionTab from '@/components/distribuidora/ReposicionTab';
import ProductosTab from '@/components/distribuidora/ProductosTab';

// ─── Tipos ────────────────────────────────────────────────────────────────────
export interface ProductoDistribuidora {
  id: string;
  nombre: string;
  sku: string | null;
  stock: number;
  precioVenta: number;
  trackStock: boolean;
  /**
   * Costo del último lote con saldo — lo que de verdad se pagó. null si el
   * producto no tiene lote vivo (82 de 380 al escribir esto).
   *
   * El panel NO lee `precios_compra` de ConectOca, aunque exista: esa tabla la
   * llena un scraper de precios online y su "proveedor" es dónde se encontró
   * un precio publicado, no a quién le compra Distribuidora. Mostrarlo como
   * proveedor inducía a error.
   */
  costoUnitario: number | null;
  /**
   * Costo del último lote, tenga saldo o no: lo que salió la última compra.
   * Es el que usa la solapa Reposición — los productos más urgentes están en
   * stock 0 y no tienen lote con saldo, así que `costoUnitario` los dejaría
   * sin precio justo a ellos.
   */
  ultimoCosto: number | null;
  /** Subcategoría de Distribuidora: Abarrotes, Lácteos, Limpieza… */
  categoria: string | null;
  /**
   * A qué proveedores se le compra, del más barato al más caro. Se carga a mano
   * en la pestaña `Proveedores` de la planilla de Distribuidora; lista vacía
   * significa que todavía no se cargó ninguno.
   */
  proveedores: { proveedor: string; precio: number | null }[];
}

/**
 * La respuesta de /api/distribuidora-data tal como la ve ESTE panel, que
 * siempre pide `incluirConectOca=1`. Sin ese parámetro la ruta no devuelve
 * `catalogo`, `ventas`, `velocidad` ni `ventanaVelocidadDias` (el dashboard
 * no los usa y no los paga), así que estos campos son obligatorios acá
 * justamente porque el fetch de abajo los pide siempre.
 */
export interface DistribuidoraData {
  ok: boolean;
  kpi: {
    totalGastos: number;
    totalFacturas: number;
    /** Stock valorizado al costo del último lote vivo. Parcial: no todos tienen lote. */
    valorStock: number;
    /** Venta intercompañía a los locales por ConectOca. */
    totalVentas: number;
  };
  gastosPorMes: { key: string; mes: string; monto: number }[];
  topProveedores: { nombre: string; monto: number }[];
  catalogo: ProductoDistribuidora[];
  ventas: {
    total: number;
    porLocal: Record<string, number>;
    porProducto: Array<{ productId: string; nombre: string; unidades: number; ingresos: number }>;
  };
  velocidad: Record<string, number>;
  ventanaVelocidadDias: number;
  /** Filas de la planilla cuyo código no corresponde a ningún producto. */
  proveedoresSinMatch: number;
  /** Filas con proveedor y SIN código: dato roto, hay que avisarlo. */
  proveedoresFilasSinCodigo: number;
  /**
   * Filas con código y sin proveedor todavía. NO es un error: la planilla se
   * entrega pre-cargada con los 379 productos, así que el día 1 son 379 y van
   * bajando a medida que el usuario carga.
   */
  proveedoresFilasSinProveedor: number;
  /**
   * Bloques de ConectOca que no se pudieron leer en este request. Un bloque
   * acá significa "no sabemos", no "está en cero": los números que dependen de
   * él se muestran como desconocidos en vez de como dato. Ver `sinRomper` en
   * la ruta.
   */
  fallos?: BloqueConectOca[];
  /**
   * Mismo gasto que los campos planos de arriba pero SIN el corte "hasta hoy"
   * que aplica /api/distribuidora-data: incluye las facturas ya cargadas cuyo
   * vencimiento todavía no llegó. Sin esto un mes futuro da $0, porque todas
   * sus fechas son posteriores a hoy. Opcional: una respuesta cacheada vieja
   * puede no traerlo.
   */
  finDeMes?: {
    kpi: { totalGastos: number; totalFacturas: number };
    gastosPorMes: { key: string; mes: string; monto: number }[];
    topProveedores: { nombre: string; monto: number }[];
  };
  error?: string;
}

function ssGet(key: string, fallback: string): string {
  try { return sessionStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

export type BloqueConectOca = 'catalogo' | 'ventas' | 'velocidad';

const ETIQUETA_BLOQUE: Record<BloqueConectOca, string> = {
  catalogo:  'el catálogo y el stock',
  ventas:    'la venta a los locales',
  velocidad: 'la velocidad de venta',
};

// ─── Formatters ───────────────────────────────────────────────────────────────
const fmt = (v: number) =>
  Math.abs(v) >= 1_000_000 ? `$${(v / 1_000_000).toFixed(1)}M` : `$${(v / 1_000).toFixed(0)}k`;
const fmtFull = (v: number) => `$${Math.round(v).toLocaleString('es-CL')}`;

function CustomTooltip({ active, payload, label }: {
  active?: boolean;
  payload?: { name: string; value: number; color: string }[];
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-2xl border px-4 py-3.5 text-[12px]"
      style={{ background: 'var(--card)', borderColor: 'var(--border-2)' }}>
      <p className="text-[10px] font-bold tracking-widest uppercase mb-2.5"
        style={{ color: 'var(--text-3)' }}>{label}</p>
      {payload.map((p, i) => (
        <div key={i} className="flex items-center justify-between gap-6 mb-1.5 last:mb-0">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: p.color }} />
            <span style={{ color: 'var(--text-2)' }}>{p.name}</span>
          </div>
          <span className="font-bold" style={{ color: 'var(--text)' }}>{fmtFull(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

function KPICard({ label, value, sub, icon: Icon, color, loading }: {
  label: string; value: string; sub?: string;
  icon: React.ElementType; color: string; loading: boolean;
}) {
  return (
    <div className="rounded-2xl p-5 border flex items-start gap-4"
      style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
      <div className={`w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 ${color}`}>
        <Icon className="w-5 h-5 text-white" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-[11px] font-medium uppercase tracking-wide mb-1"
          style={{ color: 'var(--text-3)' }}>{label}</p>
        {loading
          ? <div className="h-7 w-28 rounded-lg animate-pulse" style={{ background: 'var(--border)' }} />
          : <p className="text-2xl font-bold leading-tight" style={{ color: 'var(--text)' }}>{value}</p>}
        {sub && !loading && (
          <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-3)' }}>{sub}</p>
        )}
      </div>
    </div>
  );
}

/**
 * Aviso de que un bloque de ConectOca no se pudo leer.
 *
 * Existe para que un vacío por error no se vea igual que un vacío real: sin
 * esto, un timeout de PostgREST dejaba "Catálogo · 0 productos" y "Valor del
 * stock $0" en pantalla como si fueran el dato.
 */
function AvisoFallos({ fallos }: { fallos: BloqueConectOca[] }) {
  if (fallos.length === 0) return null;
  const lista = fallos.map(f => ETIQUETA_BLOQUE[f]).join(', ');
  return (
    <div className="rounded-2xl border p-4 flex items-start gap-3"
      style={{ background: 'var(--card)', borderColor: '#F59E0B' }}>
      <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" style={{ color: '#F59E0B' }} />
      <div className="text-[13px]" style={{ color: 'var(--text-2)' }}>
        <p className="font-semibold" style={{ color: 'var(--text)' }}>
          No se pudo leer {lista} desde ConectOca.
        </p>
        <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-3)' }}>
          No es que esté en cero: no hay dato. Las compras a proveedores, que
          salen de la planilla, sí son correctas. Probá recargar en un rato.
        </p>
      </div>
    </div>
  );
}

// ─── Componente principal ─────────────────────────────────────────────────────
/** useSearchParams necesita un <Suspense> arriba o `next build` falla al prerenderizar. */
export default function DistribuidoraPage() {
  return (
    <Suspense fallback={null}>
      <DistribuidoraContenido />
    </Suspense>
  );
}

type Tab = 'resumen' | 'reposicion' | 'productos';

function DistribuidoraContenido() {
  const [data, setData]       = useState<DistribuidoraData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState<string | null>(null);

  const { desde: defDesde, hasta: defHasta } = defaultMesRange();
  const [mesDesde, setMesDesde] = useState(defDesde);
  const [mesHasta, setMesHasta] = useState(defHasta);
  // Toggle "Total / Hasta hoy", igual que en el dashboard y en Producción.
  const [modoGastos, setModoGastos] = useState<'total' | 'hastaHoy'>('total');
  useEffect(() => {
    setModoGastos(ssGet('distri_modoGastos', 'total') as 'total' | 'hastaHoy');
  }, []);
  useEffect(() => {
    try { sessionStorage.setItem('distri_modoGastos', modoGastos); } catch {}
  }, [modoGastos]);

  // La solapa activa vive en la URL para poder compartir el link.
  const searchParams = useSearchParams();
  const tabInicial = searchParams.get('tab');
  const [tab, setTab] = useState<Tab>(
    tabInicial === 'reposicion' || tabInicial === 'productos' ? tabInicial : 'resumen',
  );
  function cambiarTab(t: Tab) {
    setTab(t);
    const url = new URL(window.location.href);
    if (t === 'resumen') url.searchParams.delete('tab');
    else url.searchParams.set('tab', t);
    window.history.replaceState(null, '', url.toString());
  }

  useEffect(() => {
    setLoading(true);
    setError(null);
    // incluirConectOca=1: el panel sí necesita catálogo, ventas y velocidad.
    // El dashboard no los pide — solo usa el gasto — y así no paga el costo
    // de calcularlos (ver el comentario en la ruta).
    const params = new URLSearchParams({ mesDesde, mesHasta, incluirConectOca: '1' });
    let cancelled = false;
    fetch(`/api/distribuidora-data?${params}`)
      .then(r => r.json())
      .then((d: DistribuidoraData) => {
        if (cancelled) return;
        if (!d.ok) { setError(d.error ?? 'No se pudo cargar'); setData(null); return; }
        setData(d);
      })
      .catch(e => { if (!cancelled) { setError(String(e)); setData(null); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [mesDesde, mesHasta]);

  // ── Variante activa de gastos (Total / Hasta hoy) ────────────────────────
  // Los campos planos de la respuesta cortan el gasto en hoy, así que un mes
  // cuyos vencimientos todavía no llegaron da $0 ahí. Decide `mesHasta`, el
  // último mes del rango elegido.
  const modoEfectivo = modoGastosEfectivo(mesHasta, modoGastos);
  // Si `finDeMes` no viene (respuesta cacheada vieja), se degrada al valor
  // plano en vez de romper.
  const usarFinDeMes = modoEfectivo === 'total' && !!data?.finDeMes;

  const kpi = usarFinDeMes
    ? { ...data!.kpi, ...data!.finDeMes!.kpi }
    : data?.kpi;
  const topProveedores = (usarFinDeMes ? data!.finDeMes!.topProveedores : data?.topProveedores) ?? [];
  // Un bloque fallado es "no sabemos": los KPIs que dependen de él muestran
  // '—' en vez de el 0 que quedó en la respuesta.
  const fallos = data?.fallos ?? [];
  const falloCatalogo = fallos.includes('catalogo');
  const falloVentas   = fallos.includes('ventas');
  const periodoLabel = mesDesde === mesHasta
    ? mesKeyToLabel(mesDesde)
    : `${mesKeyToLabel(mesDesde)} – ${mesKeyToLabel(mesHasta)}`;

  // Solo la compra a proveedores, mes a mes — una sola serie, igual que el
  // título de la tarjeta ("Compras a proveedores por mes").
  //
  // El spec pedía "evolución mensual de venta contra compra", pero la venta no
  // está acá: el API devuelve `ventas.total` para el período consultado, no
  // una serie por mes. Agregarla requiere un campo nuevo en el API y es una
  // decisión de alcance todavía no tomada, así que el gráfico muestra lo que
  // tiene y lo dice.
  const chartData = useMemo(() => {
    if (!data) return [];
    const gastosPorMes = modoEfectivo === 'total'
      ? (data.finDeMes?.gastosPorMes ?? data.gastosPorMes)
      : data.gastosPorMes;
    return gastosPorMes.map(g => ({ mes: g.mes, compras: g.monto }));
  }, [data, modoEfectivo]);

  const diferencia = (kpi?.totalVentas ?? 0) - (kpi?.totalGastos ?? 0);

  return (
    <main className="flex-1 min-h-screen p-3 sm:p-5 md:p-7 space-y-6" style={{ background: 'var(--bg)' }}>

      {/* ── Header ──────────────────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-cyan-600 flex items-center justify-center shadow-md">
            <Truck className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold leading-tight" style={{ color: 'var(--text)' }}>
              Distribuidora
            </h1>
            <p className="text-[12px]" style={{ color: 'var(--text-3)' }}>
              Compras · Venta a locales · Stock · Reposición
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {/* Toggle Total / Hasta hoy — sólo sobre el mes en curso. En un mes
              futuro el modo ya está forzado a 'total' y en uno cerrado las dos
              vistas dan el mismo número. Esta condición debe quedar idéntica a
              la de `modoEfectivo`. */}
          {esMesActualChile(mesHasta) && (
            <button
              onClick={() => setModoGastos(m => m === 'total' ? 'hastaHoy' : 'total')}
              title={modoGastos === 'total'
                ? 'Mostrando el mes completo, incluidas las facturas que vencen más adelante'
                : 'Mostrando sólo las facturas vencidas hasta hoy'}
              className="px-3 py-1.5 rounded-xl border text-[12px] font-semibold transition-colors"
              style={{
                background: modoGastos === 'total' ? 'var(--active-bg)' : 'var(--card)',
                borderColor: 'var(--border)',
                color: modoGastos === 'total' ? 'var(--active-text)' : 'var(--text-2)',
              }}
            >
              {modoGastos === 'total' ? 'Total' : 'Hasta hoy'}
            </button>
          )}
          {/* MesPicker maneja su propio estado de apertura: solo recibe el
              rango y el callback. */}
          <MesPicker
            desde={mesDesde} hasta={mesHasta}
            onChange={(d, h) => { setMesDesde(d); setMesHasta(h); }}
          />
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border p-4 text-[13px]"
          style={{ background: 'var(--card)', borderColor: 'var(--border)', color: 'var(--text-2)' }}>
          {error}
        </div>
      )}

      {!loading && <AvisoFallos fallos={fallos} />}

      {/* ── Solapas ─────────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-1 p-1 rounded-xl w-fit"
        style={{ background: 'var(--card)', border: '1px solid var(--border)' }}>
        {([['resumen', 'Resumen'], ['reposicion', 'Reposición'], ['productos', 'Productos']] as const)
          .map(([id, texto]) => (
            <button
              key={id}
              onClick={() => cambiarTab(id)}
              className="px-4 py-1.5 rounded-lg text-[12px] font-semibold transition-colors"
              style={{
                background: tab === id ? 'var(--active-bg)' : 'transparent',
                color:      tab === id ? 'var(--active-text)' : 'var(--text-2)',
              }}
            >
              {texto}
            </button>
          ))}
      </div>

      {tab === 'resumen' && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <KPICard
              label="Venta a los locales"
              value={kpi && !falloVentas ? fmt(kpi.totalVentas) : '—'}
              sub={falloVentas ? 'Sin dato: falló ConectOca' : 'Intercompañía: no suma al grupo'}
              icon={TrendingUp} color="bg-cyan-600" loading={loading}
            />
            <KPICard
              label="Compras a proveedores"
              value={kpi ? fmt(kpi.totalGastos) : '—'}
              sub={kpi ? `${kpi.totalFacturas} facturas` : undefined}
              icon={ShoppingCart} color="bg-orange-500" loading={loading}
            />
            {/* Sin la venta, la Diferencia sería "menos el gasto entero" en
                rojo — un número inventado. Mejor decir que no se sabe. */}
            <KPICard
              label="Diferencia"
              value={kpi && !falloVentas ? fmt(diferencia) : '—'}
              sub={falloVentas
                ? 'Sin dato: falta la venta'
                : 'Vende a costo: debería ser cercana a cero'}
              icon={Scale}
              color={falloVentas
                ? 'bg-slate-400'
                : Math.abs(diferencia) > (kpi?.totalVentas ?? 0) * 0.1 ? 'bg-red-500' : 'bg-emerald-500'}
              loading={loading}
            />
            <KPICard
              label="Valor del stock"
              value={kpi && !falloCatalogo ? fmt(kpi.valorStock) : '—'}
              sub={falloCatalogo
                ? 'Sin dato: falló ConectOca'
                : data
                  ? `${data.catalogo.filter(p => p.costoUnitario !== null).length} de ${data.catalogo.length} productos valorizados`
                  : undefined}
              icon={Boxes} color="bg-blue-500" loading={loading}
            />
          </div>

          <div className="rounded-2xl border p-5"
            style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
            <h2 className="text-[14px] font-semibold mb-4" style={{ color: 'var(--text)' }}>
              Compras a proveedores por mes
            </h2>
            {loading
              ? <div className="h-56 rounded-xl animate-pulse" style={{ background: 'var(--border)' }} />
              : chartData.length === 0
                ? <p className="text-center py-10 text-[13px]" style={{ color: 'var(--text-3)' }}>Sin datos para el período</p>
                : (
                  <ResponsiveContainer width="100%" height={240}>
                    <BarChart data={chartData} barCategoryGap="30%" maxBarSize={36}>
                      <CartesianGrid strokeDasharray="4 2" stroke="var(--chart-grid)" vertical={false} />
                      <XAxis dataKey="mes" tick={{ fontSize: 11, fill: 'var(--chart-axis)' }} axisLine={false} tickLine={false} />
                      <YAxis tickFormatter={v => fmt(v)} tick={{ fontSize: 11, fill: 'var(--chart-axis)' }} axisLine={false} tickLine={false} width={56} />
                      <Tooltip content={<CustomTooltip />} cursor={{ fill: 'var(--hover)', radius: 6 }} />
                      <Legend iconType="circle" iconSize={7} wrapperStyle={{ fontSize: '11px', paddingTop: '14px' }}
                        formatter={v => <span style={{ color: 'var(--chart-axis)' }}>{v}</span>} />
                      <Bar dataKey="compras" name="Compras" fill="#F97316" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-2xl border p-5"
              style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
              <h2 className="text-[14px] font-semibold mb-4" style={{ color: 'var(--text)' }}>
                Venta por local · {periodoLabel}
              </h2>
              {loading ? <div className="h-44 rounded-xl animate-pulse" style={{ background: 'var(--border)' }} />
                : !data || falloVentas || Object.keys(data.ventas.porLocal).length === 0
                  ? <p className="text-center py-10 text-[13px]" style={{ color: 'var(--text-3)' }}>
                      {falloVentas ? 'No se pudo leer la venta desde ConectOca' : 'Sin ventas en el período'}
                    </p>
                  : (
                    <div className="space-y-2">
                      {Object.entries(data.ventas.porLocal)
                        .sort(([, a], [, b]) => b - a)
                        .map(([local, monto]) => (
                          <div key={local} className="flex items-center justify-between text-[13px]">
                            <span style={{ color: 'var(--text-2)' }}>{local}</span>
                            <span className="font-semibold" style={{ color: 'var(--text)' }}>{fmtFull(monto)}</span>
                          </div>
                        ))}
                    </div>
                  )}
            </div>

            <div className="rounded-2xl border p-5"
              style={{ background: 'var(--card)', borderColor: 'var(--border)' }}>
              <h2 className="text-[14px] font-semibold mb-4" style={{ color: 'var(--text)' }}>
                Top proveedores
              </h2>
              {loading ? <div className="h-44 rounded-xl animate-pulse" style={{ background: 'var(--border)' }} />
                : !topProveedores.length
                  ? <p className="text-center py-10 text-[13px]" style={{ color: 'var(--text-3)' }}>Sin datos</p>
                  : (
                    <div className="space-y-2">
                      {topProveedores.slice(0, 8).map(p => (
                        <div key={p.nombre} className="flex items-center justify-between text-[13px]">
                          <span className="truncate pr-3" style={{ color: 'var(--text-2)' }}>{p.nombre}</span>
                          <span className="font-semibold flex-shrink-0" style={{ color: 'var(--text)' }}>{fmtFull(p.monto)}</span>
                        </div>
                      ))}
                    </div>
                  )}
            </div>
          </div>
        </>
      )}

      {/* Las dos solapas se arman sobre el catálogo: si no se pudo leer, no
          hay nada honesto que mostrar — una tabla vacía diría "no hay que
          pedir nada", que es lo contrario de "no sabemos". El aviso de arriba
          ya explica qué pasó. */}
      {tab === 'reposicion' && !falloCatalogo && (
        <ReposicionTab
          catalogo={data?.catalogo ?? []}
          velocidad={data?.velocidad ?? {}}
          ventanaDias={data?.ventanaVelocidadDias ?? 30}
          sinMatch={data?.proveedoresSinMatch ?? 0}
          filasSinCodigo={data?.proveedoresFilasSinCodigo ?? 0}
          filasSinProveedor={data?.proveedoresFilasSinProveedor ?? 0}
          loading={loading}
        />
      )}

      {tab === 'productos' && !falloCatalogo && (
        <ProductosTab
          catalogo={data?.catalogo ?? []}
          ventas={data?.ventas.porProducto ?? []}
          periodoLabel={periodoLabel}
          loading={loading}
        />
      )}
    </main>
  );
}
