// src/app/registros/gastos-fijos/CargaMes.tsx
'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Plus, Trash2 } from 'lucide-react';
import { formatCLPFull } from '@/lib/mock-data';
import { GASTO_FIJO_API_PATH, GASTO_FIJO_DESTINOS, GASTO_FIJO_MAX_LINEAS, type GastoFijoRecord } from '@/lib/gestion-locales/gasto-fijo-contract';
import CatalogoSelect from '../CatalogoSelect';
import { controlClass, errorClass, panelClass, primaryButton, secondaryButton } from '../facturas/invoice-ui';
import {
  borradorDesdeMes, categoriasRepetidas, lineaVacia, mesAnteriorKey, montoDesdeTexto, totalBorrador, type LineaBorrador,
} from './gasto-fijo-ui';

type Errores = { formulario?: string; lineas?: Record<number, Partial<Record<'categoria' | 'monto' | 'nota', string>>> };

async function leerMes(destino: string, mes: string): Promise<GastoFijoRecord[]> {
  const response = await fetch(`${GASTO_FIJO_API_PATH}?${new URLSearchParams({ mes, destino })}`, { cache: 'no-store' });
  const body: { gastos?: GastoFijoRecord[]; message?: string } | null = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(body?.gastos)) throw new Error(body?.message ?? 'No se pudo leer el mes.');
  return body.gastos;
}

export default function CargaMes({ mesActual, onGuardado }: { mesActual: string; onGuardado: () => void }) {
  const [destino, setDestino] = useState('');
  const [mes, setMes] = useState(mesActual);
  const [lineas, setLineas] = useState<LineaBorrador[]>(() => [lineaVacia()]);
  const [existentes, setExistentes] = useState<GastoFijoRecord[]>([]);
  const [confirmado, setConfirmado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [errores, setErrores] = useState<Errores>({});
  const [estado, setEstado] = useState<'libre' | 'trayendo' | 'guardando'>('libre');
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());

  useEffect(() => {
    setConfirmado(false);
    if (!destino || !mes) { setExistentes([]); return; }
    let vigente = true;
    leerMes(destino, mes).then((g) => { if (vigente) setExistentes(g); }).catch(() => { if (vigente) setExistentes([]); });
    return () => { vigente = false; };
  }, [destino, mes]);

  const repetidas = useMemo(() => categoriasRepetidas(lineas, existentes), [lineas, existentes]);
  const total = totalBorrador(lineas);
  const totalExistente = existentes.reduce((s, g) => s + g.monto, 0);

  function cambiar(clave: string, campo: 'categoria' | 'monto' | 'nota', valor: string) {
    setLineas((actual) => actual.map((l) => (l.clave === clave ? { ...l, [campo]: valor } : l)));
    setRequestId(crypto.randomUUID()); // otro contenido, otro envío
  }

  async function traerAnterior() {
    if (!destino) { setErrores({ formulario: 'Elige el destino antes de traer el mes anterior.' }); return; }
    setEstado('trayendo'); setAviso(null); setErrores({});
    try {
      const previos = await leerMes(destino, mesAnteriorKey(mes));
      if (!previos.length) setAviso('El mes anterior no tiene gastos registrados para este destino.');
      else { setLineas(borradorDesdeMes(previos)); setRequestId(crypto.randomUUID()); }
    } catch (error) {
      setErrores({ formulario: error instanceof Error ? error.message : 'No se pudo leer el mes anterior.' });
    } finally {
      setEstado('libre');
    }
  }

  async function guardar(evento: React.FormEvent) {
    evento.preventDefault();
    setAviso(null);
    if (!destino) { setErrores({ formulario: 'Elige el destino.' }); return; }
    if (existentes.length && !confirmado) {
      setErrores({ formulario: 'Este mes ya tiene gastos. Confirma que no es una carga repetida.' });
      return;
    }
    setEstado('guardando'); setErrores({});
    try {
      const response = await fetch(GASTO_FIJO_API_PATH, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          destino, periodo: mes, requestId,
          lineas: lineas.map((l) => ({ categoria: l.categoria, monto: montoDesdeTexto(l.monto) ?? 0, nota: l.nota.trim() || null })),
        }),
      });
      const body: { guardados?: number; message?: string; errors?: Errores } | null = await response.json().catch(() => null);
      if (!response.ok) { setErrores({ formulario: body?.message ?? 'No se pudo guardar.', lineas: body?.errors?.lineas }); return; }
      setAviso(`Se guardaron ${body?.guardados ?? lineas.length} gastos de ${mes}.`);
      setLineas([lineaVacia()]); setRequestId(crypto.randomUUID()); setConfirmado(false);
      setExistentes(await leerMes(destino, mes).catch(() => []));
      onGuardado();
    } catch {
      setErrores({ formulario: 'No pudimos conectar con Gastos fijos. Intenta de nuevo.' });
    } finally {
      setEstado('libre');
    }
  }

  return (
    <form onSubmit={guardar} className={`${panelClass} space-y-4 p-4 sm:p-5`} noValidate>
      <h2 className="text-base font-bold">Cargar mes</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm font-semibold">Destino
          <select className={controlClass} value={destino} onChange={(e) => setDestino(e.target.value)} aria-label="Destino">
            <option value="">Elige un destino</option>
            {GASTO_FIJO_DESTINOS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="text-sm font-semibold">Mes
          <input type="month" className={controlClass} value={mes} onChange={(e) => setMes(e.target.value)} aria-label="Mes" />
        </label>
        <div className="flex items-end">
          <button type="button" className={secondaryButton} onClick={traerAnterior} disabled={estado !== 'libre'}>Traer mes anterior</button>
        </div>
      </div>

      {existentes.length > 0 && (
        <div className={errorClass}>
          <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <div>
            <p>Este mes ya tiene {existentes.length} {existentes.length === 1 ? 'gasto' : 'gastos'} por {formatCLPFull(totalExistente)}.</p>
            <label className="mt-1 flex items-center gap-2">
              <input type="checkbox" checked={confirmado} onChange={(e) => setConfirmado(e.target.checked)} />
              Confirmo que no es una carga repetida
            </label>
          </div>
        </div>
      )}

      <ul className="space-y-3">
        {lineas.map((linea, i) => {
          const err = errores.lineas?.[i] ?? {};
          const repetida = repetidas.has(linea.categoria.replace(/\s+/g, ' ').trim().toLowerCase());
          return (
            <li key={linea.clave} role="group" aria-label={`Gasto ${i + 1}`} className="grid gap-2 sm:grid-cols-[2fr_1fr_2fr_auto] sm:items-start">
              <CatalogoSelect catalogo="categoria_gasto_fijo" name={`categoria-${i}`} label={`Categoría ${i + 1}`}
                value={linea.categoria} onValueChange={(v) => cambiar(linea.clave, 'categoria', v)}
                errors={err.categoria ? { [`categoria-${i}`]: err.categoria } : undefined} required />
              <label className="text-sm font-semibold">Monto {i + 1}
                <input inputMode="numeric" className={controlClass} value={linea.monto} aria-invalid={Boolean(err.monto)}
                  onChange={(e) => cambiar(linea.clave, 'monto', e.target.value)} aria-label={`Monto ${i + 1}`} />
                {err.monto && <span className="text-xs text-[var(--risk-text)]">{err.monto}</span>}
              </label>
              <label className="text-sm font-semibold">Nota {i + 1}
                <input className={controlClass} value={linea.nota} maxLength={500}
                  onChange={(e) => cambiar(linea.clave, 'nota', e.target.value)} aria-label={`Nota ${i + 1}`} />
                {repetida && <span className="text-xs text-[var(--risk-text)]">Ya existe en este mes</span>}
              </label>
              <button type="button" className={`${secondaryButton} sm:mt-6`} aria-label={`Quitar gasto ${i + 1}`}
                disabled={lineas.length === 1} onClick={() => setLineas((a) => a.filter((l) => l.clave !== linea.clave))}>
                <Trash2 aria-hidden="true" className="size-4" />
              </button>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className={secondaryButton} disabled={lineas.length >= GASTO_FIJO_MAX_LINEAS}
          onClick={() => setLineas((a) => [...a, lineaVacia()])}>
          <Plus aria-hidden="true" className="mr-1 inline size-4" />Agregar línea
        </button>
        <p className="flex gap-1.5 text-sm"><span>Total del mes</span><strong>{formatCLPFull(total)}</strong></p>
      </div>

      {errores.formulario && <p className={errorClass} role="alert">{errores.formulario}</p>}
      {aviso && <p role="status" className="text-sm font-semibold text-[var(--brand-navy)]">{aviso}</p>}
      <button type="submit" className={primaryButton} disabled={estado !== 'libre'}>Guardar mes</button>
    </form>
  );
}
