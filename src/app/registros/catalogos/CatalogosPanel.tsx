'use client';

import React, { useEffect, useState } from 'react';
import {
  CATALOGO_API_PATH, CATALOGO_ETIQUETAS, CATALOGOS,
  type CatalogoEntrada, type CatalogoNombre,
} from '@/lib/gestion-locales/catalogo-contract';
import { controlClass, errorClass, panelClass, primaryButton, secondaryButton } from '../facturas/invoice-ui';

type Accion =
  | { clase: 'resolver'; id: string; valor: string; estado: 'aprobado' | 'descartado'; fusionar: boolean }
  | { clase: 'tipo'; id: string; valor: string };

export default function CatalogosPanel() {
  const [catalogo, setCatalogo] = useState<CatalogoNombre>('proveedor');
  const [entradas, setEntradas] = useState<CatalogoEntrada[]>([]);
  const [accion, setAccion] = useState<Accion | null>(null);
  const [motivo, setMotivo] = useState('');
  const [destino, setDestino] = useState('');
  // Los tipos se cargan aparte: son de otro catálogo que el de la lista.
  const [tipos, setTipos] = useState<CatalogoEntrada[]>([]);
  const [tipoElegido, setTipoElegido] = useState('');
  const [aviso, setAviso] = useState<string | null>(null);
  const [recarga, setRecarga] = useState(0);

  // La carga se define dentro del efecto, como en InvoiceHistory: una función
  // externa invocada desde el efecto hace que el linter vea un setState
  // alcanzable de forma síncrona. El contador fuerza la recarga tras resolver.
  useEffect(() => {
    const request = new AbortController();

    async function cargar() {
      try {
        const response = await fetch(`${CATALOGO_API_PATH}?catalogo=${catalogo}`, {
          signal: request.signal, cache: 'no-store',
        });
        const body: { entradas?: CatalogoEntrada[] } | null = await response.json().catch(() => null);
        if (request.signal.aborted) return;
        setEntradas(Array.isArray(body?.entradas) ? body.entradas : []);
      } catch {
        // Si la consulta falla se conserva la lista anterior.
      }
    }

    async function cargarTipos() {
      if (catalogo !== 'producto_merma') { setTipos([]); return; }
      try {
        const response = await fetch(`${CATALOGO_API_PATH}?catalogo=tipo_merma`, {
          signal: request.signal, cache: 'no-store',
        });
        const body: { entradas?: CatalogoEntrada[] } | null = await response.json().catch(() => null);
        if (request.signal.aborted) return;
        setTipos((body?.entradas ?? []).filter((entrada) => entrada.estado === 'aprobado'));
      } catch {
        // Sin tipos el panel sigue resolviendo estados; solo no se asigna.
      }
    }

    void cargar();
    void cargarTipos();
    return () => request.abort();
  }, [catalogo, recarga]);

  // Las pendientes primero: son las que esperan una decisión.
  const visibles = entradas
    .filter((entrada) => entrada.estado !== 'descartado')
    .sort((a, b) => (a.estado === b.estado
      ? a.valor.localeCompare(b.valor)
      : a.estado === 'pendiente' ? -1 : 1));
  const aprobadas = entradas.filter((entrada) => entrada.estado === 'aprobado');

  const nombreDelTipo = (id: string | null) => tipos.find((entrada) => entrada.id === id)?.valor ?? null;

  function abrir(entrada: CatalogoEntrada, estado: 'aprobado' | 'descartado', fusionar: boolean) {
    setAccion({ clase: 'resolver', id: entrada.id, valor: entrada.valor, estado, fusionar });
    setMotivo('');
    setDestino('');
    setAviso(null);
  }

  function abrirTipo(entrada: CatalogoEntrada) {
    setAccion({ clase: 'tipo', id: entrada.id, valor: entrada.valor });
    setMotivo('');
    setTipoElegido(entrada.perteneceA ?? '');
    setAviso(null);
  }

  async function confirmar() {
    if (!accion) return;
    if (!motivo.trim()) { setAviso('Ingresa un motivo.'); return; }
    if (accion.clase === 'resolver' && accion.fusionar && !destino) {
      setAviso('Elige con cuál fusionar.'); return;
    }
    const fallo = accion.clase === 'tipo' ? 'No se pudo asignar el tipo.' : 'No se pudo resolver la entrada.';

    try {
      const response = await fetch(CATALOGO_API_PATH, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(accion.clase === 'tipo'
          ? { id: accion.id, perteneceA: tipoElegido || null, motivo: motivo.trim() }
          : {
            id: accion.id,
            estado: accion.estado,
            destino: accion.fusionar ? destino : null,
            motivo: motivo.trim(),
          }),
      });
      if (!response.ok) { setAviso(fallo); return; }
      setAccion(null);
      setRecarga((previo) => previo + 1);
    } catch {
      setAviso(fallo);
    }
  }

  return (
    <section aria-labelledby="catalogos-title" className={panelClass}>
      <div className="border-b border-[var(--border-2)] px-4 py-4 sm:px-5">
        <h2 id="catalogos-title" className="text-[15px] font-bold">Catálogos</h2>
        <label htmlFor="catalogo-nombre" className="mb-1 mt-3 block text-[13px] font-semibold">Catálogo</label>
        <select
          id="catalogo-nombre"
          className={controlClass}
          value={catalogo}
          onChange={(event) => { setCatalogo(event.target.value as CatalogoNombre); setAccion(null); }}
        >
          {CATALOGOS.map((nombre) => (
            <option key={nombre} value={nombre}>{CATALOGO_ETIQUETAS[nombre]}</option>
          ))}
        </select>
      </div>

      <ul className="divide-y divide-[var(--border-2)]">
        {visibles.map((entrada) => (
          <li key={entrada.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <p className="font-semibold [overflow-wrap:anywhere]">{entrada.valor}</p>
              <p className="text-[12px] text-[var(--text-2)]">
                {entrada.estado === 'pendiente' ? 'Pendiente' : 'Aprobado'} · {entrada.creadoPor}
                {catalogo === 'producto_merma'
                  && ` · ${nombreDelTipo(entrada.perteneceA) ?? 'sin tipo, se ofrece en todos'}`}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {catalogo === 'producto_merma' && entrada.estado === 'aprobado' && (
                <button type="button" className={secondaryButton} onClick={() => abrirTipo(entrada)}>
                  {`Asignar tipo a ${entrada.valor}`}
                </button>
              )}
            </div>
            {entrada.estado === 'pendiente' && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className={secondaryButton} onClick={() => abrir(entrada, 'aprobado', false)}>
                  {`Aprobar ${entrada.valor}`}
                </button>
                <button type="button" className={secondaryButton} onClick={() => abrir(entrada, 'descartado', false)}>
                  {`Descartar ${entrada.valor}`}
                </button>
                <button type="button" className={secondaryButton} onClick={() => abrir(entrada, 'descartado', true)}>
                  {`Fusionar ${entrada.valor}`}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {accion && (
        <div className="border-t border-[var(--border-2)] px-4 py-4 sm:px-5">
          {accion.clase === 'tipo' && (
            <>
              <label htmlFor="catalogo-tipo" className="mb-1 block text-[13px] font-semibold">Tipo de merma</label>
              <select
                id="catalogo-tipo"
                className={controlClass}
                value={tipoElegido}
                onChange={(event) => setTipoElegido(event.target.value)}
              >
                <option value="">Sin tipo: se ofrece en todos</option>
                {tipos.map((entrada) => (
                  <option key={entrada.id} value={entrada.id}>{entrada.valor}</option>
                ))}
              </select>
            </>
          )}
          {accion.clase === 'resolver' && accion.fusionar && (
            <>
              <label htmlFor="catalogo-destino" className="mb-1 block text-[13px] font-semibold">Fusionar con</label>
              <select
                id="catalogo-destino"
                className={controlClass}
                value={destino}
                onChange={(event) => setDestino(event.target.value)}
              >
                <option value="">Elige una entrada</option>
                {aprobadas.map((entrada) => (
                  <option key={entrada.id} value={entrada.id}>{entrada.valor}</option>
                ))}
              </select>
            </>
          )}
          <label htmlFor="catalogo-motivo" className="mb-1 mt-3 block text-[13px] font-semibold">Motivo</label>
          <input
            id="catalogo-motivo"
            className={controlClass}
            value={motivo}
            onChange={(event) => { setMotivo(event.target.value); setAviso(null); }}
          />
          {aviso && <p role="alert" className={`mt-2 ${errorClass}`}>{aviso}</p>}
          <button type="button" className={`mt-3 ${primaryButton}`} onClick={confirmar}>Confirmar</button>
        </div>
      )}
    </section>
  );
}
