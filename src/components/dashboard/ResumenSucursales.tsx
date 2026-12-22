'use client';

import Skeleton from '@/components/ui/Skeleton';

function formatCLPInt(v: number) {
  return '$' + Math.round(v).toLocaleString('es-CL');
}

/** Compacto, para los montos referenciales que acompañan a la cifra principal. */
function formatCLPCorto(v: number) {
  const n = Math.round(v);
  if (n >= 1_000_000) return '$' + (n / 1_000_000).toFixed(1).replace('.', ',') + 'M';
  if (n >= 1_000)     return '$' + Math.round(n / 1_000) + 'k';
  return '$' + n.toLocaleString('es-CL');
}

interface SucursalRow {
  nombre: string;
  valor: number;
  porcentaje: number;
  color: string;
}

interface ResumenSucursalesProps {
  distribucion: SucursalRow[];
  /**
   * `gastos` es lo que SUMA al total del grupo. `referencial` es la parte que
   * se muestra pero no suma, porque ya la anotó otra unidad.
   *
   * Para las 4 sucursales `referencial` es 0: su gasto es todo real. Para
   * Producción se parte en dos — el costo del pan que vendió afuera suma (no
   * lo contó nadie más), y el del pan que le vendió a las sucursales queda
   * referencial, porque cada local ya lo anotó como "Panadería y Pastelería"
   * en sus Facturas. Distribuidora va entera en `referencial`: traspasa a
   * costo y el local registra esa misma plata.
   */
  gastosPorSucursal: Record<string, { gastos: number; referencial?: number }>;
  totalVentas: number;
  loading: boolean;
  /**
   * Venta intercompañía de las unidades que no le venden a nadie de afuera
   * (hoy: Distribuidora, que le traspasa mercadería a los locales por
   * ConectOca). Se muestra en gris con "ref." para que la fila no quede en
   * blanco, pero NO entra en el total de ventas del pie: el local ya registra
   * esa misma plata cuando revende al público.
   */
  ventasReferenciales?: Record<string, number>;
}

export default function ResumenSucursales({
  distribucion, gastosPorSucursal, totalVentas, loading, ventasReferenciales = {},
}: ResumenSucursalesProps) {
  if (loading) return <Skeleton className="h-full min-h-[200px]" />;

  const conVentas  = new Set(distribucion.map(d => d.nombre));
  // El pie suma solo la parte real de cada fila. La referencial nunca entra,
  // tenga o no ventas propias la unidad.
  const totalGastos = Object.values(gastosPorSucursal)
    .reduce((s, v) => s + v.gastos, 0);
  // Unidades sin venta propia en el período: Distribuidora siempre, y también
  // Producción en un mes sin pan externo. Van con el mismo trato referencial,
  // ver el comentario de la fila más abajo.
  const soloGastos = Object.entries(gastosPorSucursal)
    .filter(([nombre, v]) => !conVentas.has(nombre) && (v.gastos + (v.referencial ?? 0)) > 0)
    .sort(([, a], [, b]) => (b.gastos + (b.referencial ?? 0)) - (a.gastos + (a.referencial ?? 0)))
    .map(([nombre, v]) => ({
      nombre,
      gastos: v.gastos,
      referencial: v.referencial ?? 0,
      ventaReferencial: ventasReferenciales[nombre] ?? 0,
    }));

  const hayFilas = distribucion.length > 0 || soloGastos.length > 0;

  return (
    <div className="bg-white dark:bg-gray-900 rounded-2xl p-5 shadow-sm border border-gray-100 dark:border-gray-800 h-full">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-bold text-gray-900 dark:text-white">Resumen por Sucursal</h3>
          <p className="text-[10px] text-gray-400 dark:text-gray-500 uppercase tracking-widest mt-0.5">
            Ventas · Gastos · Índice 60 · Participación
          </p>
        </div>
      </div>

      {/* overflow-x-auto para scroll horizontal en mobile */}
      <div className="overflow-x-auto -mx-5 px-5">
        <table className="w-full text-[12px] min-w-[360px]">
          <thead>
            <tr className="text-gray-400 dark:text-gray-500 uppercase text-[10px] tracking-wider border-b border-gray-100 dark:border-gray-800">
              <th className="text-left pb-2 font-semibold">Sucursal</th>
              <th className="text-right pb-2 font-semibold">Ventas</th>
              <th className="text-right pb-2 font-semibold hidden sm:table-cell">Gastos</th>
              <th className="text-right pb-2 font-semibold hidden md:table-cell">Índice 60</th>
              <th className="text-right pb-2 font-semibold">% Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50 dark:divide-gray-800">
            {distribucion.map((suc) => {
              const gastos      = gastosPorSucursal[suc.nombre]?.gastos ?? 0;
              const referencial = gastosPorSucursal[suc.nombre]?.referencial ?? 0;
              // El Índice 60 compara lo que esta unidad vendió contra lo que le
              // costó VENDER ESO — por eso usa la parte real del gasto, no la
              // referencial (que produjo lo que vendió otro). Para Producción
              // eso significa el costo del pan externo contra la venta externa,
              // que sí es un ratio con sentido.
              const indice = suc.valor > 0 && gastos > 0 ? (gastos / suc.valor) * 100 : null;
              const indiceOk = indice !== null && indice <= 50;
              return (
                <tr key={suc.nombre} className="hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
                  <td className="py-2.5">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: suc.color }} />
                      <span className="font-semibold text-gray-800 dark:text-gray-200">{suc.nombre}</span>
                    </div>
                  </td>
                  <td className="py-2.5 text-right font-semibold text-gray-900 dark:text-white">
                    {formatCLPInt(suc.valor)}
                  </td>
                  <td
                    className="py-2.5 text-right font-medium hidden sm:table-cell"
                    title={referencial > 0
                      ? `${formatCLPInt(gastos)} es el costo de lo que vendió afuera y suma al grupo. Los otros ${formatCLPInt(referencial)} ya los pagó el local al comprarle.`
                      : undefined}
                  >
                    {gastos > 0 ? (
                      <span className="text-red-500 dark:text-red-400">{formatCLPInt(gastos)}</span>
                    ) : (
                      <span className="text-gray-400 dark:text-gray-500">{referencial > 0 ? '' : '—'}</span>
                    )}
                    {referencial > 0 && (
                      <span className="ml-1 text-[10px] text-gray-400 dark:text-gray-500">
                        {gastos > 0 ? '+ ' : ''}{formatCLPCorto(referencial)}
                        <span className="ml-0.5 text-[9px] uppercase tracking-wider">ref.</span>
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 text-right hidden md:table-cell">
                    {indice !== null ? (
                      <span className={`font-semibold ${indiceOk ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500 dark:text-red-400'}`}>
                        {indice.toFixed(1)}%
                      </span>
                    ) : '—'}
                  </td>
                  {/* El % de participación SÍ se muestra en las referenciales:
                      su venta externa entra en el total del pie, así que el
                      porcentaje tiene significado y esconderlo rompería que la
                      columna sume 100%. Lo que no aplica es el Índice 60. */}
                  <td className="py-2.5 text-right">
                    <span className="inline-flex items-center justify-end gap-1.5">
                      <div className="h-1.5 rounded-full bg-blue-100 dark:bg-blue-950 w-12 lg:w-16 overflow-hidden">
                        <div className="h-full rounded-full bg-blue-500" style={{ width: suc.porcentaje + '%' }} />
                      </div>
                      <span className="text-gray-500 dark:text-gray-400 w-7 text-right">{suc.porcentaje}%</span>
                    </span>
                  </td>
                </tr>
              );
            })}

            {/* Filas sin venta propia. Todas son referenciales por definición:
                si una unidad no le vende a nadie de afuera, lo que gasta ya lo
                absorbió el local que le compró. Por eso van todas en gris con
                "ref.", igual que Producción — antes Distribuidora se pintaba en
                rojo y parecía un gasto del grupo que sí sumaba. */}
            {soloGastos.map(({ nombre, gastos, referencial, ventaReferencial }) => (
              <tr key={nombre} className="hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
                <td className="py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full flex-shrink-0 border border-dashed border-gray-300 dark:border-gray-600" />
                    <span className="font-semibold text-gray-800 dark:text-gray-200">{nombre}</span>
                    <span className="text-[9px] uppercase tracking-wider text-gray-400 dark:text-gray-500">
                      ref.
                    </span>
                  </div>
                </td>
                {/* Su venta también es intercompañía: se ve pero no suma al
                    pie, porque el local ya la registra cuando revende. */}
                <td
                  className="py-2.5 text-right text-gray-400 dark:text-gray-500"
                  title={ventaReferencial > 0 ? 'Venta interna a los locales: no suma al total del grupo' : undefined}
                >
                  {ventaReferencial > 0 ? (
                    <>
                      {formatCLPInt(ventaReferencial)}
                      <span className="ml-1 text-[9px] uppercase tracking-wider">ref.</span>
                    </>
                  ) : '—'}
                </td>
                <td className="py-2.5 text-right font-medium hidden sm:table-cell">
                  {gastos > 0 && (
                    <span className="text-red-500 dark:text-red-400">{formatCLPInt(gastos)}</span>
                  )}
                  {referencial > 0 && (
                    <span className="text-gray-400 dark:text-gray-500">
                      {gastos > 0 ? <span className="ml-1 text-[10px]">+ {formatCLPCorto(referencial)}</span> : formatCLPInt(referencial)}
                      <span className="ml-1 text-[9px] uppercase tracking-wider">ref.</span>
                    </span>
                  )}
                </td>
                <td className="py-2.5 text-right text-gray-400 dark:text-gray-500 hidden md:table-cell">—</td>
                <td className="py-2.5 text-right text-gray-400 dark:text-gray-500">—</td>
              </tr>
            ))}
          </tbody>
          {hayFilas && (
            <tfoot className="border-t border-gray-200 dark:border-gray-700">
              <tr>
                <td className="pt-2.5 font-bold text-gray-900 dark:text-white text-[11px] uppercase tracking-wide">Total</td>
                <td className="pt-2.5 text-right font-bold text-gray-900 dark:text-white">{formatCLPInt(totalVentas)}</td>
                <td className="pt-2.5 text-right font-bold text-red-500 dark:text-red-400 hidden sm:table-cell">{formatCLPInt(totalGastos)}</td>
                <td className="pt-2.5 text-right hidden md:table-cell">
                  {totalVentas > 0 ? (
                    <span className={`font-bold ${(totalGastos / totalVentas) * 100 <= 50 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500 dark:text-red-400'}`}>
                      {((totalGastos / totalVentas) * 100).toFixed(1)}%
                    </span>
                  ) : '—'}
                </td>
                <td className="pt-2.5 text-right text-gray-400 dark:text-gray-500 font-semibold">100%</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {!hayFilas && (
        <p className="text-center text-gray-400 dark:text-gray-500 text-[12px] py-8">
          Sin datos para el período seleccionado
        </p>
      )}
    </div>
  );
}
