'use client';

import { Plus } from 'lucide-react';
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  CATALOGO_API_PATH, catalogoLimite, type CatalogoEntrada, type CatalogoNombre,
} from '@/lib/gestion-locales/catalogo-contract';
import { controlClass, focusClass } from './facturas/invoice-ui';

/** Misma normalización que el índice único de la tabla: así el selector
 *  considera «coca  cola» y «Coca Cola» el mismo valor, igual que la base. */
function clave(valor: string) {
  return valor.replace(/\s+/gu, ' ').trim().toLowerCase();
}

export default function CatalogoSelect({ catalogo, name, label, initialValue, required, errors, onValueChange }: {
  catalogo: CatalogoNombre;
  name: string;
  label: string;
  initialValue?: string | null;
  required?: boolean;
  errors?: Partial<Record<string, string>>;
  /** Para los formularios que cambian otro campo según lo elegido acá. */
  onValueChange?: (valor: string) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [entradas, setEntradas] = useState<CatalogoEntrada[]>([]);
  // El input va sin controlar para que form.reset() lo limpie como a los demás
  // campos; el estado solo sigue el texto escrito, para decidir si ofrecer el
  // alta. Por eso hay que escuchar el reset del formulario y seguirlo.
  const [valor, setValor] = useState(initialValue ?? '');
  const [aviso, setAviso] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const error = errors?.[name];

  const cargar = useCallback(async () => {
    try {
      const response = await fetch(`${CATALOGO_API_PATH}?catalogo=${catalogo}`, { cache: 'no-store' });
      const body: { entradas?: CatalogoEntrada[] } | null = await response.json().catch(() => null);
      if (Array.isArray(body?.entradas)) setEntradas(body.entradas);
    } catch {
      // Sin catálogo el campo sigue aceptando texto libre: no se bloquea la carga.
    }
  }, [catalogo]);

  useEffect(() => { void cargar(); }, [cargar]);

  useEffect(() => {
    const formulario = input.current?.form;
    if (!formulario) return;
    const alResetear = () => { setValor(initialValue ?? ''); setAviso(null); onValueChange?.(initialValue ?? ''); };
    formulario.addEventListener('reset', alResetear);
    return () => formulario.removeEventListener('reset', alResetear);
  }, [initialValue, onValueChange]);

  const disponibles = entradas.filter((entrada) => entrada.estado !== 'descartado');
  const escrito = clave(valor);
  const yaExiste = disponibles.some((entrada) => clave(entrada.valor) === escrito);

  async function agregar() {
    setGuardando(true);
    try {
      const response = await fetch(CATALOGO_API_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogo, valor: valor.replace(/\s+/gu, ' ').trim() }),
      });
      if (response.ok) {
        setAviso('Se agregó y queda pendiente de revisión.');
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

  return (
    <div className="min-w-0">
      <div className="mb-1.5 text-[13px] font-semibold">
        <label htmlFor={id}>{label}</label>
        {required && <span aria-hidden="true" className="ml-1 text-[var(--text-2)]">*</span>}
      </div>
      <input
        id={id}
        name={name}
        list={`${id}-opciones`}
        className={controlClass}
        required={required}
        maxLength={catalogoLimite(catalogo)}
        ref={input}
        defaultValue={initialValue ?? ''}
        aria-invalid={error ? true : undefined}
        onChange={(event) => { setValor(event.target.value); setAviso(null); onValueChange?.(event.target.value); }}
      />
      <datalist id={`${id}-opciones`}>
        {disponibles.map((entrada) => <option key={entrada.id} value={entrada.valor} />)}
      </datalist>
      {escrito && !yaExiste && (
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
