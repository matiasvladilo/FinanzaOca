// src/app/registros/gastos-fijos/GastosFijosHistorial.tsx
'use client';

import React, { useEffect, useState } from 'react';
import { formatCLPFull } from '@/lib/mock-data';
import {
  destinoLabel, GASTO_FIJO_API_PATH, GASTO_FIJO_DESTINOS, periodoKey,
  type GastoFijoAction, type GastoFijoRecord, type GastoFijoResumen,
} from '@/lib/gestion-locales/gasto-fijo-contract';
import { controlClass, errorClass, panelClass, secondaryButton } from '../facturas/invoice-ui';
import GastoFijoAccion from './GastoFijoAccion';

type Filtros = { destino: string; desde: string; hasta: string; categoria: string; pagina: number };

export default function GastosFijosHistorial({ version }: { version: number }) {
  const [filtros, setFiltros] = useState<Filtros>({ destino: '', desde: '', hasta: '', categoria: '', pagina: 1 });
  const [datos, setDatos] = useState<{ gastos: GastoFijoRecord[]; resumen: GastoFijoResumen; hayMas: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accion, setAccion] = useState<{ gasto: GastoFijoRecord; tipo: GastoFijoAction } | null>(null);
  const [recarga, setRecarga] = useState(0);

  useEffect(() => {
    let vigente = true; // una respuesta atrasada no pisa a la de los filtros actuales
    async function cargar() {
      const params = new URLSearchParams({ pagina: String(filtros.pagina) });
      if (filtros.destino) params.set('destino', filtros.destino);
      if (filtros.desde) params.set('desde', filtros.desde);
      if (filtros.hasta) params.set('hasta', filtros.hasta);
      if (filtros.categoria.trim()) params.set('categoria', filtros.categoria.trim());
      const response = await fetch(`${GASTO_FIJO_API_PATH}?${params}`, { cache: 'no-store' }).catch(() => null);
      const body = await response?.json().catch(() => null);
      if (!vigente) return;
      if (!response?.ok || !Array.isArray(body?.gastos)) { setError(body?.message ?? 'No se pudo cargar el historial.'); return; }
      setError(null);
      setDatos({ gastos: body.gastos, resumen: body.resumen, hayMas: Boolean(body.hayMas) });
    }
    void cargar();
    return () => { vigente = false; };
  }, [filtros, version, recarga]);

  const cambiar = (campo: keyof Filtros, valor: string) => setFiltros((f) => ({ ...f, [campo]: valor, pagina: 1 }));

  return (
    <section className={`${panelClass} space-y-3 p-4 sm:p-5`} aria-labelledby="gastos-fijos-historial">
      <h2 id="gastos-fijos-historial" className="text-base font-bold">Gastos registrados</h2>
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="text-sm font-semibold">Filtrar destino
          <select className={controlClass} value={filtros.destino} onChange={(e) => cambiar('destino', e.target.value)}>
            <option value="">Todos</option>
            {GASTO_FIJO_DESTINOS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="text-sm font-semibold">Desde<input type="month" className={controlClass} value={filtros.desde} onChange={(e) => cambiar('desde', e.target.value)} /></label>
        <label className="text-sm font-semibold">Hasta<input type="month" className={controlClass} value={filtros.hasta} onChange={(e) => cambiar('hasta', e.target.value)} /></label>
        <label className="text-sm font-semibold">Categoría<input className={controlClass} value={filtros.categoria} onChange={(e) => cambiar('categoria', e.target.value)} /></label>
      </div>
      {error && <p className={errorClass} role="alert">{error}</p>}
      {datos && (
        <>
          <p className="text-sm">{datos.resumen.cantidad} gastos · <strong>{formatCLPFull(datos.resumen.total)}</strong></p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left"><th>Mes</th><th>Destino</th><th>Categoría</th><th className="text-right">Monto</th><th>Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead>
              <tbody>
                {datos.gastos.map((g) => (
                  <tr key={g.id} className={g.estado === 'anulado' ? 'opacity-60' : undefined}>
                    <td>{periodoKey(g)}</td><td>{destinoLabel(g.destino)}</td>
                    <td>{g.categoria}{g.nota && <span className="block text-xs text-[var(--text-2)]">{g.nota}</span>}</td>
                    <td className="text-right">{formatCLPFull(g.monto)}</td>
                    <td>{g.estado === 'anulado' ? 'Anulado' : 'Registrado'}</td>
                    <td className="space-x-1 whitespace-nowrap">
                      {g.estado === 'registrado' ? (
                        <>
                          <button type="button" className={secondaryButton} onClick={() => setAccion({ gasto: g, tipo: 'corregir' })}>Corregir</button>
                          <button type="button" className={secondaryButton} onClick={() => setAccion({ gasto: g, tipo: 'anular' })}>Anular</button>
                        </>
                      ) : (
                        <button type="button" className={secondaryButton} onClick={() => setAccion({ gasto: g, tipo: 'restaurar' })}>Restaurar</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex gap-2">
            <button type="button" className={secondaryButton} disabled={filtros.pagina === 1} onClick={() => setFiltros((f) => ({ ...f, pagina: f.pagina - 1 }))}>Anterior</button>
            <button type="button" className={secondaryButton} disabled={!datos.hayMas} onClick={() => setFiltros((f) => ({ ...f, pagina: f.pagina + 1 }))}>Siguiente</button>
          </div>
        </>
      )}
      {accion && (
        <GastoFijoAccion gasto={accion.gasto} accion={accion.tipo} onCerrar={() => setAccion(null)}
          onHecho={() => { setAccion(null); setRecarga((n) => n + 1); }} />
      )}
    </section>
  );
}
