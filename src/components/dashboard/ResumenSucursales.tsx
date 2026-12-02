'use client';

import { useState } from 'react';
import Skeleton from '@/components/ui/Skeleton';

function formatCLPInt(v: number) {
  return '$' + Math.round(v).toLocaleString('es-CL');
}

interface SucursalRow {
  nombre: string;
  valor: number;
  porcentaje: number;
  color: string;
}

interface ResumenSucursalesProps {
  distribucion: SucursalRow[];
  gastosPorSucursal: Record<string, { gastos: number }>;
  totalVentas: number;
  loading: boolean;
  /**
   * Unidades cuyo gasto se muestra pero NO suma al total del pie: su costo ya
   * está contado en las Facturas del local que les compró. Hoy: Producción,
   * que le vende pan a las sucursales a costo. Distinto de las filas "solo
   * gastos" (Distribuidora), que ni siquiera tienen venta propia que mostrar.
   */
  gastosReferenciales?: string[];
  /**
   * Cuánto de lo que gastó cada sucursal fue comprarle a otra unidad del grupo
   * (hoy: el pan que le compra a Producción, proveedor "Panadería y
   * Pastelería"). Habilita el toggle "Sin compras internas" de esta tarjeta.
   *
   * Si no se pasa, el toggle no aparece y la tarjeta se comporta como antes.
   */
  gastosIntercompania?: Record<string, number>;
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
  distribucion, gastosPorSucursal, totalVentas, loading, gastosReferenciales = [],
  gastosIntercompania, ventasReferenciales = {},
}: ResumenSucursalesProps) {
  // Por defecto se descuentan las compras internas: esa plata no sale del
  // grupo, así que el Índice 60 "limpio" de cada local es el que la excluye.
  // El toggle permite volver a la vista de siempre, donde cada local carga su
  // costo de mercadería completo, que es como lo gestiona su encargado.
  const [sinIntercompania, setSinIntercompania] = useState(true);

  if (loading) return <Skeleton className="h-full min-h-[200px]" />;

  const hayIntercompania = !!gastosIntercompania
    && Object.values(gastosIntercompania).some(v => v > 0);
  const descontando = hayIntercompania && sinIntercompania;
  const intercompaniaDe = (nombre: string) =>
    descontando ? (gastosIntercompania?.[nombre] ?? 0) : 0;

  // Unidades que aportan gastos pero no ventas (hoy: Distribuidora, que
  // vende a costo a los locales — su gasto ya está contado en las Facturas
  // de cada local, por eso se muestra como fila referencial pero NO entra
  // en el total del pie, igual que en "Gastos Totales" del dashboard).
  const referenciales = new Set(gastosReferenciales);
  const conVentas  = new Set(distribucion.map(d => d.nombre));
  const gastoDe = (nombre: string) =>
    Math.max(0, (gastosPorSucursal[nombre]?.gastos ?? 0) - intercompaniaDe(nombre));
  const totalGastos = Object.keys(gastosPorSucursal)
    .filter(nombre => conVentas.has(nombre) && !referenciales.has(nombre))
    .reduce((s, nombre) => s + gastoDe(nombre), 0);
  // Unidades sin venta propia en el período: Distribuidora siempre, y también
  // una referencial que ese mes no vendió nada afuera (ej. un mes sin pan
  // externo). Todas van con el mismo trato referencial, ver el comentario de
  // la fila más abajo.
  const soloGastos = Object.entries(gastosPorSucursal)
    .filter(([nombre, v]) => !conVentas.has(nombre) && v.gastos > 0)
    .sort(([, a], [, b]) => b.gastos - a.gastos)
    .map(([nombre, v]) => ({
      nombre,
      gastos: v.gastos,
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
        {hayIntercompania && (
          <button
            onClick={() => setSinIntercompania(v => !v)}
            title={descontando
              ? 'Mostrando el gasto sin lo que cada local le compró a Producción. Clic para ver el costo de mercadería completo.'
              : 'Mostrando el costo de mercadería completo de cada local. Clic para descontar lo que le compró a Producción.'}
            aria-pressed={descontando}
            className={`flex-shrink-0 text-[10px] font-semibold uppercase tracking-wider px-2 py-1 rounded-lg border transition-colors ${
              descontando
                ? 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-300 border-blue-200 dark:border-blue-900'
                : 'bg-transparent text-gray-400 dark:text-gray-500 border-gray-200 dark:border-gray-700 hover:text-gray-600 dark:hover:text-gray-300'
            }`}
          >
            {descontando ? 'Sin compras internas' : 'Gasto completo'}
          </button>
        )}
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
              const gastos = gastoDe(suc.nombre);
              const descontado = intercompaniaDe(suc.nombre);
              const esReferencial = referenciales.has(suc.nombre);
              // Sin Índice 60 para las referenciales: su gasto y su venta no
              // se corresponden (el gasto produce lo que vendió el local, no
              // lo que vendió afuera), así que el ratio no significa nada.
              const indice = !esReferencial && suc.valor > 0 ? (gastos / suc.valor) * 100 : null;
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
                  <td className="py-2.5 text-right font-medium hidden sm:table-cell">
                    {gastos > 0 ? (
                      <span
                        className={esReferencial ? 'text-gray-400 dark:text-gray-500' : 'text-red-500 dark:text-red-400'}
                        title={descontado > 0 ? `Sin ${formatCLPInt(descontado)} de compras a Producción` : undefined}
                      >
                        {formatCLPInt(gastos)}
                        {esReferencial && (
                          <span className="ml-1 text-[9px] uppercase tracking-wider">ref.</span>
                        )}
                        {descontado > 0 && (
                          <span className="ml-1 text-[9px] uppercase tracking-wider text-gray-400 dark:text-gray-500">neto</span>
                        )}
                      </span>
                    ) : '—'}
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
            {soloGastos.map(({ nombre, gastos, ventaReferencial }) => (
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
                <td className="py-2.5 text-right font-medium hidden sm:table-cell text-gray-400 dark:text-gray-500">
                  {formatCLPInt(gastos)}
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
