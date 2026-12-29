'use client';

import { Pencil, Plus, Trash2 } from 'lucide-react';
import React, { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CATALOGO_API_PATH, CATALOGO_ETIQUETAS, CATALOGOS, catalogoAdmiteDesactivacion, catalogoLimite,
  type CatalogoEntrada, type CatalogoNombre,
} from '@/lib/gestion-locales/catalogo-contract';
import { validarValorCatalogo } from '@/lib/gestion-locales/catalogo-input';
import { controlClass, errorClass, focusClass, panelClass, primaryButton, secondaryButton } from '../facturas/invoice-ui';

type Accion =
  | { clase: 'guardar'; entrada: CatalogoEntrada | null }
  | { clase: 'resolver'; entrada: CatalogoEntrada; estado: 'aprobado' | 'descartado'; fusionar: boolean }
  | { clase: 'eliminar'; entrada: CatalogoEntrada }
  | { clase: 'disponibilidad'; entrada: CatalogoEntrada; activo: boolean };

const eliminarButton = `min-h-11 cursor-pointer rounded-xl border border-[var(--risk-border)] px-3.5 py-2 text-[13px] font-semibold text-[var(--risk-text)] hover:bg-[var(--hover)] disabled:cursor-not-allowed disabled:opacity-60 ${focusClass}`;
const ordenEstado = { pendiente: 0, aprobado: 1, inactivo: 2, descartado: 3 };
const etiquetaEstado = { pendiente: 'Pendiente', aprobado: 'Aprobado', inactivo: 'Inactivo', descartado: 'Descartado' };

function etiquetaDisponibilidad(activo: boolean) {
  return activo ? 'Reactivar' : 'Desactivar';
}

function tituloDeAccion(accion: Accion) {
  if (accion.clase === 'guardar') return accion.entrada ? `Editar ${accion.entrada.valor}` : 'Nueva entrada';
  if (accion.clase === 'eliminar') return `Eliminar ${accion.entrada.valor}`;
  if (accion.clase === 'disponibilidad') return `${etiquetaDisponibilidad(accion.activo)} ${accion.entrada.valor}`;
  if (accion.fusionar) return `Fusionar ${accion.entrada.valor}`;
  return `${accion.estado === 'aprobado' ? 'Aprobar' : 'Descartar'} ${accion.entrada.valor}`;
}

export default function CatalogosPanel() {
  const [catalogo, setCatalogo] = useState<CatalogoNombre>('proveedor');
  const [entradas, setEntradas] = useState<CatalogoEntrada[]>([]);
  const [cargando, setCargando] = useState(true);
  const [errorLista, setErrorLista] = useState('');
  const [accion, setAccion] = useState<Accion | null>(null);
  const [valor, setValor] = useState('');
  const [destino, setDestino] = useState('');
  const [tipos, setTipos] = useState<CatalogoEntrada[]>([]);
  const [tipoElegido, setTipoElegido] = useState('');
  const [aviso, setAviso] = useState('');
  const [confirmacion, setConfirmacion] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [recarga, setRecarga] = useState(0);
  const envioEnCurso = useRef(false);
  const formulario = useRef<HTMLFormElement>(null);
  const nuevaEntrada = useRef<HTMLButtonElement>(null);
  const devolverFoco = useRef<HTMLButtonElement | null>(null);
  const esProducto = catalogo === 'producto_merma';

  useEffect(() => {
    const request = new AbortController();
    async function cargar() {
      try {
        const response = await fetch(`${CATALOGO_API_PATH}?catalogo=${catalogo}`, {
          signal: request.signal, cache: 'no-store',
        });
        const body: { entradas?: CatalogoEntrada[]; message?: string } | null = await response.json().catch(() => null);
        if (request.signal.aborted) return;
        if (response.ok && Array.isArray(body?.entradas)) setEntradas(body.entradas);
        else setErrorLista(body?.message || 'No se pudo cargar el catálogo.');
      } catch {
        if (!request.signal.aborted) setErrorLista('No se pudo cargar el catálogo.');
      } finally {
        if (!request.signal.aborted) setCargando(false);
      }
    }

    async function cargarTipos() {
      if (!esProducto) return;
      try {
        const response = await fetch(`${CATALOGO_API_PATH}?catalogo=tipo_merma`, {
          signal: request.signal, cache: 'no-store',
        });
        const body: { entradas?: CatalogoEntrada[] } | null = await response.json().catch(() => null);
        if (request.signal.aborted || !response.ok || !Array.isArray(body?.entradas)) return;
        setTipos(body.entradas.filter((entrada) => entrada.estado === 'aprobado'));
      } catch {
        // Una caída de los tipos no impide gestionar el nombre del producto.
      }
    }

    void cargar();
    void cargarTipos();
    return () => request.abort();
  }, [catalogo, esProducto, recarga]);

  useEffect(() => {
    if (accion) {
      const campo = formulario.current?.querySelector<HTMLElement>('input, select')
        ?? formulario.current?.querySelector<HTMLElement>(accion.clase === 'eliminar' ? 'button[type="button"]' : 'button[type="submit"]');
      campo?.focus();
    }
    else if (devolverFoco.current) {
      devolverFoco.current.focus();
      devolverFoco.current = null;
    }
  }, [accion]);

  const visibles = entradas
    .filter((entrada) => entrada.estado !== 'descartado')
    .sort((a, b) => ordenEstado[a.estado] - ordenEstado[b.estado] || a.valor.localeCompare(b.valor));
  const aprobadas = entradas.filter((entrada) => entrada.estado === 'aprobado');
  const accionesDeshabilitadas = guardando || cargando || Boolean(errorLista);
  const guardadoDirecto = accion?.clase === 'guardar';
  const permiteDisponibilidad = catalogoAdmiteDesactivacion(catalogo);
  const mostrarTipo = guardadoDirecto && esProducto;
  const nombreDelTipo = (id: string | null) => tipos.find((entrada) => entrada.id === id)?.valor;

  function abrir(siguiente: Accion, origen: HTMLButtonElement) {
    devolverFoco.current = origen;
    setAccion(siguiente);
    setValor(siguiente.entrada?.valor ?? '');
    setDestino('');
    setTipoElegido(siguiente.entrada?.perteneceA ?? '');
    setAviso('');
    setConfirmacion('');
  }

  function recargar() {
    setCargando(true);
    setErrorLista('');
    setRecarga((previo) => previo + 1);
  }

  function cambiarCatalogo(nombre: CatalogoNombre) {
    devolverFoco.current = null;
    setAccion(null);
    setConfirmacion('');
    setEntradas([]);
    setTipos([]);
    setErrorLista('');
    setCargando(true);
    setCatalogo(nombre);
  }

  async function confirmar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!accion || envioEnCurso.current) return;
    const valorLimpio = validarValorCatalogo(catalogo, valor);
    if (accion.clase === 'guardar' && !valorLimpio) {
      setAviso('Ingresa un nombre válido.');
      formulario.current?.querySelector<HTMLInputElement>('#catalogo-valor')?.focus();
      return;
    }
    if (accion.clase === 'resolver' && accion.fusionar && !destino) {
      setAviso('Elige con cuál fusionar.');
      formulario.current?.querySelector<HTMLSelectElement>('#catalogo-destino')?.focus();
      return;
    }

    let metodo = 'PATCH';
    let datos: Record<string, unknown>;
    let exito: string;
    let fallo: string;
    const perteneceA = tipoElegido || null;
    switch (accion.clase) {
      case 'guardar':
        if (!accion.entrada) metodo = 'POST';
        datos = { operacion: 'guardar', catalogo, valor: valorLimpio };
        if (accion.entrada) Object.assign(datos, { id: accion.entrada.id, revision: accion.entrada.revision });
        if (esProducto) datos.perteneceA = perteneceA;
        exito = accion.entrada ? 'Cambios guardados.' : 'Entrada creada y aprobada.';
        fallo = accion.entrada ? 'No se pudieron guardar los cambios.' : 'No se pudo crear la entrada.';
        break;
      case 'disponibilidad':
        datos = { operacion: 'disponibilidad', id: accion.entrada.id, revision: accion.entrada.revision, activo: accion.activo };
        exito = accion.activo ? 'Entrada reactivada.' : 'Entrada desactivada.';
        fallo = 'No se pudo cambiar la disponibilidad.';
        break;
      case 'eliminar':
        metodo = 'DELETE';
        datos = { id: accion.entrada.id, revision: accion.entrada.revision };
        exito = 'Entrada eliminada.';
        fallo = 'No se pudo eliminar la entrada.';
        break;
      case 'resolver':
        datos = { id: accion.entrada.id, estado: accion.estado, destino: accion.fusionar ? destino : null };
        exito = accion.fusionar ? 'Entrada fusionada.' : accion.estado === 'aprobado' ? 'Entrada aprobada.' : 'Entrada descartada.';
        fallo = 'No se pudo resolver la entrada.';
        break;
    }

    envioEnCurso.current = true;
    setGuardando(true);
    setAviso('');
    try {
      const response = await fetch(CATALOGO_API_PATH, {
        method: metodo,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(datos),
      });
      if (!response.ok) {
        const body: { message?: string } | null = await response.json().catch(() => null);
        setAviso(body?.message || fallo);
        return;
      }
      devolverFoco.current = nuevaEntrada.current;
      setAccion(null);
      setConfirmacion(exito);
      recargar();
    } catch {
      setAviso(fallo);
    } finally {
      envioEnCurso.current = false;
      setGuardando(false);
    }
  }

  return (
    <section aria-labelledby="catalogos-title" className={panelClass}>
      <div className="space-y-3 border-b border-[var(--border-2)] px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="catalogos-title" className="text-[15px] font-bold">Catálogos</h2>
          <button ref={nuevaEntrada} type="button" disabled={guardando} className={`${primaryButton} inline-flex items-center gap-1.5`}
            onClick={(event) => abrir({ clase: 'guardar', entrada: null }, event.currentTarget)}>
            <Plus aria-hidden="true" className="size-4" /> Nueva entrada
          </button>
        </div>
        <label htmlFor="catalogo-nombre" className="block text-[13px] font-semibold">
          Catálogo
          <select id="catalogo-nombre" className={`${controlClass} mt-1`} value={catalogo} disabled={guardando}
            onChange={(event) => cambiarCatalogo(event.target.value as CatalogoNombre)}>
            {CATALOGOS.map((nombre) => <option key={nombre} value={nombre}>{CATALOGO_ETIQUETAS[nombre]}</option>)}
          </select>
        </label>
      </div>

      {accion && (
        <form ref={formulario} aria-labelledby="catalogo-accion" onSubmit={confirmar} noValidate
          className="space-y-3 border-b border-[var(--border-2)] bg-[var(--hover)] px-4 py-4 sm:px-5">
          <h3 id="catalogo-accion" className="font-bold wrap-anywhere">{tituloDeAccion(accion)}</h3>
          {guardadoDirecto && (
            <p className="text-sm text-[var(--text-2)]">
              {accion.entrada ? 'Los cambios se aplican a futuras selecciones.' : 'La entrada queda aprobada y disponible para futuras selecciones.'}
              {' Los registros históricos conservan el valor guardado.'}
            </p>
          )}
          {accion.clase === 'disponibilidad' && (
            <p className="text-sm text-[var(--text-2)]">
              {accion.activo
                ? 'Volverá a aparecer al ingresar registros.'
                : 'Se ocultará al ingresar registros. Los registros anteriores seguirán visibles en el historial.'}
            </p>
          )}
          {accion.clase === 'eliminar' && (
            <p className="text-sm text-[var(--text-2)]">
              La entrada se quitará del catálogo. Los registros anteriores conservarán su nombre.
            </p>
          )}
          <fieldset disabled={guardando} className="space-y-3">
            {(guardadoDirecto || (accion.clase === 'resolver' && accion.fusionar)) && (
              <div className="grid gap-3 sm:grid-cols-2">
                {guardadoDirecto && (
                  <label className="block min-w-0 text-[13px] font-semibold" htmlFor="catalogo-valor">
                    Nombre
                    <input id="catalogo-valor" required maxLength={catalogoLimite(catalogo)} className={`${controlClass} mt-1`} value={valor}
                      onChange={(event) => { setValor(event.target.value); setAviso(''); }} />
                  </label>
                )}
                {mostrarTipo && (
                  <label htmlFor="catalogo-tipo" className="block min-w-0 text-[13px] font-semibold">
                    Tipo de merma
                    <select id="catalogo-tipo" className={`${controlClass} mt-1`} value={tipoElegido}
                      onChange={(event) => { setTipoElegido(event.target.value); setAviso(''); }}>
                      <option value="">Sin tipo, se ofrece en todos</option>
                      {tipoElegido && !nombreDelTipo(tipoElegido) && <option value={tipoElegido}>Tipo asignado</option>}
                      {tipos.map((entrada) => <option key={entrada.id} value={entrada.id}>{entrada.valor}</option>)}
                    </select>
                  </label>
                )}
                {accion.clase === 'resolver' && accion.fusionar && (
                  <label htmlFor="catalogo-destino" className="block min-w-0 text-[13px] font-semibold">
                    Fusionar con
                    <select id="catalogo-destino" required className={`${controlClass} mt-1`} value={destino}
                      onChange={(event) => { setDestino(event.target.value); setAviso(''); }}>
                      <option value="">Elige una entrada</option>
                      {aprobadas.map((entrada) => <option key={entrada.id} value={entrada.id}>{entrada.valor}</option>)}
                    </select>
                  </label>
                )}
              </div>
            )}
            {aviso && <p role="alert" className={errorClass}>{aviso}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={accion.clase === 'eliminar' ? eliminarButton : primaryButton}>
                {guardando ? 'Guardando…' : accion.clase === 'eliminar' ? 'Eliminar' : accion.clase === 'disponibilidad'
                  ? etiquetaDisponibilidad(accion.activo) : guardadoDirecto ? 'Guardar' : 'Confirmar'}
              </button>
              <button type="button" className={secondaryButton} onClick={() => setAccion(null)}>Cancelar</button>
            </div>
          </fieldset>
        </form>
      )}

      <div role="status">
        {confirmacion && <p className="border-b border-[var(--border-2)] px-4 py-3 text-sm font-semibold text-[var(--brand-navy)] sm:px-5">{confirmacion}</p>}
      </div>
      {cargando && <p role="status" className="px-4 py-3 text-sm text-[var(--text-2)] sm:px-5">Cargando catálogo…</p>}
      {errorLista && (
        <div className="space-y-2 px-4 py-3 sm:px-5">
          <p role="alert" className={errorClass}>{errorLista}</p>
          <button type="button" className={secondaryButton} onClick={recargar}>Reintentar</button>
        </div>
      )}
      {!cargando && !errorLista && visibles.length === 0 && <p className="px-4 py-4 text-sm text-[var(--text-2)] sm:px-5">Este catálogo está vacío.</p>}
      <ul className="divide-y divide-[var(--border-2)]">
        {visibles.map((entrada) => (
          <li key={entrada.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <p className="font-semibold wrap-anywhere">{entrada.valor}</p>
              <p className="text-[12px] text-[var(--text-2)]">
                {etiquetaEstado[entrada.estado]} · {entrada.creadoPor}
                {esProducto && ` · ${entrada.perteneceA ? nombreDelTipo(entrada.perteneceA) ?? 'tipo asignado' : 'sin tipo, se ofrece en todos'}`}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={accionesDeshabilitadas} className={`${secondaryButton} inline-flex items-center gap-1.5`}
                aria-label={`Editar ${entrada.valor}`} onClick={(event) => abrir({ clase: 'guardar', entrada }, event.currentTarget)}>
                <Pencil aria-hidden="true" className="size-3.5" /> Editar
              </button>
              {permiteDisponibilidad && (entrada.estado === 'aprobado' || entrada.estado === 'inactivo') && (
                <button type="button" disabled={accionesDeshabilitadas} className={secondaryButton}
                  aria-label={`${etiquetaDisponibilidad(entrada.estado === 'inactivo')} ${entrada.valor}`}
                  onClick={(event) => abrir({ clase: 'disponibilidad', entrada, activo: entrada.estado === 'inactivo' }, event.currentTarget)}>
                  {etiquetaDisponibilidad(entrada.estado === 'inactivo')}
                </button>
              )}
              {entrada.estado === 'pendiente' && (
                <>
                  <button type="button" disabled={accionesDeshabilitadas} className={secondaryButton}
                    onClick={(event) => abrir({ clase: 'resolver', entrada, estado: 'aprobado', fusionar: false }, event.currentTarget)}>
                    {`Aprobar ${entrada.valor}`}
                  </button>
                  <button type="button" disabled={accionesDeshabilitadas} className={secondaryButton}
                    onClick={(event) => abrir({ clase: 'resolver', entrada, estado: 'descartado', fusionar: false }, event.currentTarget)}>
                    {`Descartar ${entrada.valor}`}
                  </button>
                  <button type="button" disabled={accionesDeshabilitadas} className={secondaryButton}
                    onClick={(event) => abrir({ clase: 'resolver', entrada, estado: 'descartado', fusionar: true }, event.currentTarget)}>
                    {`Fusionar ${entrada.valor}`}
                  </button>
                </>
              )}
              <button type="button" disabled={accionesDeshabilitadas} className={`${eliminarButton} inline-flex items-center gap-1.5`}
                aria-label={`Eliminar ${entrada.valor}`} onClick={(event) => abrir({ clase: 'eliminar', entrada }, event.currentTarget)}>
                <Trash2 aria-hidden="true" className="size-3.5" /> Eliminar
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
