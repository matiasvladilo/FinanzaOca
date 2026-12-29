'use client';

import { ChevronDown, Plus } from 'lucide-react';
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  CATALOGO_API_PATH, catalogoLimite, catalogoSoloAdmin, type CatalogoEntrada, type CatalogoNombre,
} from '@/lib/gestion-locales/catalogo-contract';
import { buscarEquivalente } from '@/lib/gestion-locales/catalogo-equivalencia';
import { controlClass, focusClass } from './facturas/invoice-ui';

/** Misma normalización que el índice único de la tabla: así el selector
 *  considera «coca  cola» y «Coca Cola» el mismo valor, igual que la base. */
function clave(valor: string) {
  return valor.replace(/\s+/gu, ' ').trim().toLowerCase();
}

function claveBusqueda(valor: string) {
  return clave(valor).normalize('NFD').replace(/\p{Diacritic}/gu, '');
}

export default function CatalogoSelect({ catalogo, name, label, initialValue, value, required, errors, onValueChange, filtrarPorTipo, soloSugerencias = false }: {
  catalogo: CatalogoNombre;
  name: string;
  label: string;
  initialValue?: string | null;
  /** Si el formulario controla el filtro, también conserva y limpia el valor. */
  value?: string;
  required?: boolean;
  errors?: Partial<Record<string, string>>;
  /** Notifica cuando se escribe o se elige una opción. */
  onValueChange?: (valor: string) => void;
  /** Solo en producto_merma: acota la lista al tipo de merma elegido. */
  filtrarPorTipo?: string;
  /** Para filtros: sugiere entradas sin ofrecer acciones sobre el catálogo. */
  soloSugerencias?: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const caja = useRef<HTMLDivElement>(null);
  const listaRef = useRef<HTMLUListElement>(null);
  const [entradas, setEntradas] = useState<CatalogoEntrada[]>([]);
  // El input va sin controlar para que form.reset() lo limpie como a los demás
  // campos; el estado solo sigue el texto escrito, para filtrar la lista y
  // decidir si ofrecer el alta. Por eso hay que escuchar el reset y seguirlo.
  const [texto, setTexto] = useState(initialValue ?? '');
  const valor = value ?? texto;
  const [abierta, setAbierta] = useState(false);
  const [resaltada, setResaltada] = useState(-1);
  const [aviso, setAviso] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const error = errors?.[name];

  const cargar = useCallback(async () => {
    try {
      const tipo = filtrarPorTipo?.trim();
      const consulta = new URLSearchParams({ catalogo, ...(tipo ? { tipo } : {}) });
      const response = await fetch(`${CATALOGO_API_PATH}?${consulta}`, { cache: 'no-store' });
      const body: { entradas?: CatalogoEntrada[] } | null = await response.json().catch(() => null);
      if (Array.isArray(body?.entradas)) setEntradas(body.entradas);
    } catch {
      // Sin catálogo el campo sigue aceptando texto libre: no se bloquea la carga.
    }
  }, [catalogo, filtrarPorTipo]);

  const debeCargar = !soloSugerencias || abierta;
  useEffect(() => { if (debeCargar) void cargar(); }, [cargar, debeCargar]);

  useEffect(() => {
    const formulario = input.current?.form;
    if (!formulario || value !== undefined) return;
    const alResetear = () => {
      setTexto(initialValue ?? '');
      setAviso(null);
      setAbierta(false);
      onValueChange?.(initialValue ?? '');
    };
    formulario.addEventListener('reset', alResetear);
    return () => formulario.removeEventListener('reset', alResetear);
  }, [initialValue, onValueChange, value]);

  // Cerrar al tocar fuera: el foco puede quedar en el input, así que no
  // alcanza con onBlur.
  useEffect(() => {
    if (!abierta) return;
    const alTocarFuera = (evento: PointerEvent) => {
      if (!caja.current?.contains(evento.target as Node)) setAbierta(false);
    };
    document.addEventListener('pointerdown', alTocarFuera);
    return () => document.removeEventListener('pointerdown', alTocarFuera);
  }, [abierta]);

  const disponibles = useMemo(
    () => entradas.filter((entrada) => entrada.estado !== 'descartado' && (soloSugerencias || entrada.estado !== 'inactivo')),
    [entradas, soloSugerencias],
  );
  const escrito = clave(valor);
  const yaExiste = disponibles.some((entrada) => clave(entrada.valor) === escrito);
  // Lo mismo que frena el servidor, pero antes de pedirlo: si lo escrito es
  // la misma entrada con otra tilde o en plural, no se ofrece crearla sino
  // usar la que ya está.
  const equivalente = soloSugerencias || yaExiste ? null : buscarEquivalente(entradas, valor);

  // Con el campo vacío se ofrecen todas; al escribir se filtra por coincidencia
  // en cualquier parte del nombre, que es como la gente busca «marley» para
  // encontrar «Café Marley».
  const normalizarBusqueda = soloSugerencias ? claveBusqueda : clave;
  const busqueda = normalizarBusqueda(valor);
  const filtradas = useMemo(() => (
    busqueda ? disponibles.filter((entrada) => normalizarBusqueda(entrada.valor).includes(busqueda)) : disponibles
  ), [disponibles, busqueda, normalizarBusqueda]);

  // Mantener a la vista la opción resaltada mientras se navega con el teclado.
  useEffect(() => {
    if (!abierta || resaltada < 0) return;
    const opcion = listaRef.current?.children[resaltada];
    // jsdom no implementa scrollIntoView, y tampoco hace falta ahí.
    if (opcion instanceof HTMLElement && typeof opcion.scrollIntoView === 'function') {
      opcion.scrollIntoView({ block: 'nearest' });
    }
  }, [abierta, resaltada]);

  function escribir(texto: string) {
    if (value === undefined) setTexto(texto);
    setAviso(null);
    setAbierta(true);
    setResaltada(-1);
    onValueChange?.(texto);
  }

  function elegir(entrada: CatalogoEntrada) {
    if (value === undefined && input.current) {
      input.current.value = entrada.valor;
      setTexto(entrada.valor);
    }
    setAviso(null);
    setAbierta(false);
    setResaltada(-1);
    onValueChange?.(entrada.valor);
    input.current?.focus();
  }

  function alTeclear(evento: React.KeyboardEvent<HTMLInputElement>) {
    if (evento.key === 'ArrowDown' || evento.key === 'ArrowUp') {
      evento.preventDefault();
      if (!abierta) { setAbierta(true); setResaltada(0); return; }
      if (!filtradas.length) return;
      const paso = evento.key === 'ArrowDown' ? 1 : -1;
      setResaltada((previa) => (previa + paso + filtradas.length) % filtradas.length);
      return;
    }
    if (evento.key === 'Enter' && abierta && resaltada >= 0 && filtradas[resaltada]) {
      // Sin esto, Enter sobre una opción enviaría el formulario.
      evento.preventDefault();
      elegir(filtradas[resaltada]);
      return;
    }
    if (evento.key === 'Enter' && soloSugerencias) setAbierta(false);
    if (evento.key === 'Escape' && abierta) {
      evento.preventDefault();
      setAbierta(false);
      setResaltada(-1);
      return;
    }
    if (evento.key === 'Tab') setAbierta(false);
  }

  async function agregar() {
    setGuardando(true);
    try {
      const response = await fetch(CATALOGO_API_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogo, valor: valor.replace(/\s+/gu, ' ').trim() }),
      });
      if (response.ok) {
        setAviso(catalogoSoloAdmin(catalogo) ? 'Se agregó al catálogo.' : 'Se agregó y queda pendiente de revisión.');
        await cargar();
      } else {
        setAviso('No se pudo agregar. Puede que ya exista.');
      }
    } catch {
      setAviso('No se pudo agregar.');
    } finally {
      setGuardando(false);
    }
  }

  const listaId = `${id}-opciones`;
  return (
    <div className="min-w-0" ref={caja}>
      <div className="mb-1.5 text-[13px] font-semibold">
        <label htmlFor={id}>{label}</label>
        {required && <span aria-hidden="true" className="ml-1 text-[var(--text-2)]">*</span>}
      </div>
      <div className="relative">
        <input
          id={id}
          name={name}
          role="combobox"
          autoComplete="off"
          aria-expanded={abierta}
          aria-controls={listaId}
          aria-autocomplete="list"
          aria-activedescendant={abierta && filtradas[resaltada] ? `${listaId}-${resaltada}` : undefined}
          className={`${controlClass} pr-10`}
          required={required}
          maxLength={catalogoLimite(catalogo)}
          ref={input}
          {...(value === undefined ? { defaultValue: initialValue ?? '' } : { value })}
          aria-invalid={error ? true : undefined}
          onChange={(evento) => escribir(evento.target.value)}
          onKeyDown={alTeclear}
          onFocus={() => setAbierta(true)}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={abierta ? `Ocultar opciones de ${label}` : `Ver opciones de ${label}`}
          onClick={() => { setAbierta((previa) => !previa); input.current?.focus(); }}
          className="absolute inset-y-0 right-0 flex w-10 cursor-pointer items-center justify-center text-[var(--text-2)]"
        >
          <ChevronDown aria-hidden="true" className={`size-4 transition-transform ${abierta ? 'rotate-180' : ''}`} />
        </button>

        {abierta && (
          <ul
            id={listaId}
            role="listbox"
            // Nombre propio: con el mismo del campo habría dos elementos con
            // idéntico nombre accesible.
            aria-label={`Opciones de ${label}`}
            ref={listaRef}
            // max-h + overflow-y: la lista completa se recorre sin empujar el
            // formulario. Con ~80 proveedores esto es lo que la hace usable.
            className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto overscroll-contain rounded-xl border border-[var(--border-2)] bg-[var(--card)] py-1 shadow-lg"
          >
            {filtradas.length === 0 && (
              <li role="presentation" className="px-3 py-2 text-[13px] text-[var(--text-2)]">
                {soloSugerencias ? 'Sin sugerencias. Puedes buscar con lo que escribiste.' : 'Sin coincidencias. Podés escribirlo igual.'}
              </li>
            )}
            {filtradas.map((entrada, indice) => (
              <li
                key={entrada.id}
                id={`${listaId}-${indice}`}
                role="option"
                aria-selected={clave(entrada.valor) === escrito}
                // pointerdown y no click: el click llega después del blur y la
                // lista ya se habría cerrado.
                onPointerDown={(evento) => { evento.preventDefault(); elegir(entrada); }}
                onPointerEnter={() => setResaltada(indice)}
                className={`cursor-pointer px-3 py-2 text-[13px] ${
                  indice === resaltada ? 'bg-[var(--active-bg)] text-[var(--active-text)]' : 'text-[var(--text)]'
                }`}
              >
                {entrada.valor}
                {(entrada.estado === 'pendiente' || entrada.estado === 'inactivo') && (
                  <span className="ml-2 text-[11px] text-[var(--text-2)]">{entrada.estado}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {escrito && !yaExiste && equivalente && equivalente.estado !== 'inactivo' && (
        <p className="mt-1 text-[12px] text-[var(--text-2)]">
          Ya existe como{' '}
          <button
            type="button"
            onClick={() => elegir(equivalente)}
            className={`cursor-pointer font-semibold text-[var(--brand-navy)] underline ${focusClass}`}
          >
            {equivalente.valor}
          </button>
          . Se diferencia solo por una tilde o el plural.
        </p>
      )}
      {!soloSugerencias && escrito && !yaExiste && !equivalente && (
        <button
          type="button"
          onClick={agregar}
          disabled={guardando}
          className={`mt-1 inline-flex min-h-9 cursor-pointer items-center gap-1 text-[13px] font-semibold text-[var(--brand-navy)] disabled:opacity-60 ${focusClass}`}
        >
          <Plus aria-hidden="true" className="size-4" />
          Agregar al catálogo
        </button>
      )}
      {aviso && <p role="status" className="mt-1 text-[12px] text-[var(--text-2)]">{aviso}</p>}
      {error && <p className="mt-1 text-[13px] text-[var(--risk-text)]">{error}</p>}
    </div>
  );
}
