'use client';

import { useState, useRef, useEffect } from 'react';
import { ChevronDown } from 'lucide-react';
import clsx from 'clsx';

interface MonthMultiSelectProps {
  /** Meses disponibles, formato "YYYY-MM", en cualquier orden. */
  mesesDisponibles: string[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  label?: string;
}

const MESES_ABREV = ['', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

function esContiguo(meses: string[]): boolean {
  for (let i = 1; i < meses.length; i++) {
    const [y0, m0] = meses[i - 1].split('-').map(Number);
    const [y1, m1] = meses[i].split('-').map(Number);
    if ((y1 * 12 + m1) - (y0 * 12 + m0) !== 1) return false;
  }
  return true;
}

function labelMes(key: string): string {
  const [anio, mes] = key.split('-');
  return `${MESES_ABREV[parseInt(mes, 10)]} ${anio}`;
}

function formatLabel(mesesOrdenados: string[]): string {
  if (mesesOrdenados.length === 0) return 'Sin período';
  if (mesesOrdenados.length === 1) return labelMes(mesesOrdenados[0]);
  if (esContiguo(mesesOrdenados)) {
    return `${labelMes(mesesOrdenados[0])} – ${labelMes(mesesOrdenados[mesesOrdenados.length - 1])}`;
  }
  if (mesesOrdenados.length <= 4) return mesesOrdenados.map(labelMes).join(', ');
  return `${mesesOrdenados.length} meses`;
}

/**
 * Años únicos presentes en la lista de meses, de más viejo a más nuevo.
 * Es el orden en que se dibujan las pestañas.
 */
export function aniosDisponibles(mesesDisponibles: string[]): string[] {
  const anios = new Set<string>();
  for (const m of mesesDisponibles) {
    const anio = m.slice(0, 4);
    if (/^\d{4}$/.test(anio)) anios.add(anio);
  }
  return [...anios].sort();
}

/**
 * En qué año abrir el panel: el del mes elegido más reciente, para que el
 * usuario caiga parado sobre lo que ya tiene seleccionado.
 *
 * Si no hay nada elegido —o lo elegido quedó en un año que ya no tiene datos,
 * que puede pasar si la planilla cambia— abre en el año más reciente con
 * datos. Sin ningún mes disponible devuelve el año en curso, que es lo único
 * sensato que se puede mostrar.
 */
export function anioInicial(selected: Set<string>, mesesDisponibles: string[]): string {
  const anios = aniosDisponibles(mesesDisponibles);
  const ordenados = [...selected].sort();
  const ultimo = ordenados[ordenados.length - 1];
  const anioDeUltimo = ultimo?.slice(0, 4);
  if (anioDeUltimo && anios.includes(anioDeUltimo)) return anioDeUltimo;
  return anios[anios.length - 1] ?? String(new Date().getFullYear());
}

export default function MonthMultiSelect({ mesesDisponibles, selected, onChange, label = 'Período' }: MonthMultiSelectProps) {
  const [open, setOpen] = useState(false);
  const [anioActivo, setAnioActivo] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  // Posicionarse en el año que corresponde, SÓLO al abrir. Si esto se
  // recalculara en cada render, pisaría la pestaña que el usuario acaba de
  // elegir a mano apenas tocara un mes.
  useEffect(() => {
    if (open) setAnioActivo(anioInicial(selected, mesesDisponibles));
    // selected y mesesDisponibles quedan fuera a propósito: sólo importan en
    // el momento de abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const ordenados = [...selected].sort();

  const anios = aniosDisponibles(mesesDisponibles);
  const conDatos = new Set(mesesDisponibles);
  // Antes de la primera apertura `anioActivo` está vacío; el fallback evita
  // renderizar una grilla sin año mientras tanto.
  const anioVisible = anioActivo || anios[anios.length - 1] || String(new Date().getFullYear());

  // Con muchos años la fila de pestañas scrollea; traer la activa a la vista
  // para que nunca quede cortada contra el borde.
  useEffect(() => {
    if (!open) return;
    tabsRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [open, anioVisible]);

  // Meses elegidos que no están en la pestaña visible. Sostienen el aviso del
  // pie, que es lo que evita que una selección multi-año se vuelva invisible.
  const enOtrosAnios = ordenados.filter(m => m.slice(0, 4) !== anioVisible);
  const anioDelAviso = enOtrosAnios[enOtrosAnios.length - 1]?.slice(0, 4);

  function seleccionarTodoElAnio() {
    const next = new Set(selected);
    for (const m of mesesDisponibles) if (m.slice(0, 4) === anioVisible) next.add(m);
    onChange(next);
  }

  function toggleMes(mes: string) {
    const next = new Set(selected);
    if (next.has(mes)) next.delete(mes); else next.add(mes);
    onChange(next);
  }

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(o => !o)}
        className="flex items-center gap-1.5 border border-transparent rounded-lg px-3.5 py-2 text-[12px] font-medium transition-all bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400"
      >
        <span className="text-[10px] font-medium opacity-70">{label}</span>
        <span className="font-semibold">{formatLabel(ordenados)}</span>
        <ChevronDown className={clsx('w-3 h-3 opacity-70 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1.5 rounded-xl z-50 p-3 w-[280px]"
          style={{ background: 'var(--card)', border: '1px solid var(--border-2)', boxShadow: 'var(--card-shadow), 0 8px 24px -8px rgba(0,0,0,0.18)' }}>
          {/* Pestañas de año, de más viejo a más nuevo. No envuelven: con
              muchos años scrollean en horizontal, así el panel nunca crece
              en alto. */}
          <div
            ref={tabsRef}
            role="tablist"
            aria-label="Año"
            className="flex gap-1 mb-3 overflow-x-auto [&::-webkit-scrollbar]:hidden"
            // scrollbarWidth: en macOS con "mostrar siempre las barras" el
            // overflow-x dibuja una barra permanente al costado de las
            // pestañas. El scroll sigue funcionando, sólo se oculta el riel.
            style={{ borderBottom: '1px solid var(--border)', scrollbarWidth: 'none' }}
          >
            {anios.map(a => {
              const activa = a === anioVisible;
              return (
                <button
                  key={a}
                  type="button"
                  role="tab"
                  aria-selected={activa}
                  onClick={() => setAnioActivo(a)}
                  className={clsx(
                    'text-[11px] font-semibold px-2.5 py-1.5 shrink-0 border-b-2 -mb-px transition-colors',
                    activa
                      ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                      : 'border-transparent hover:text-blue-600',
                  )}
                  style={activa ? undefined : { color: 'var(--text-3)' }}
                >
                  {a}
                </button>
              );
            })}
          </div>

          {/* Grilla fija de 12: los meses sin datos ocupan su celda apagados,
              así las columnas alinean y cada mes está siempre en el mismo
              lugar, mire el año que mire. */}
          <div className="grid grid-cols-4 gap-1.5">
            {Array.from({ length: 12 }, (_, i) => {
              const mes = i + 1;
              const key = `${anioVisible}-${String(mes).padStart(2, '0')}`;
              const disponible = conDatos.has(key);
              const activo = selected.has(key);
              return (
                <button
                  key={key}
                  type="button"
                  disabled={!disponible}
                  aria-pressed={activo}
                  title={disponible ? undefined : 'Sin facturas cargadas en este mes'}
                  onClick={() => toggleMes(key)}
                  className={clsx(
                    'text-[11px] font-medium rounded-lg px-2 py-1.5 border transition-colors',
                    !disponible
                      ? 'border-transparent cursor-default'
                      : activo
                        ? 'bg-blue-50 dark:bg-blue-950 border-transparent text-blue-600 dark:text-blue-400 font-bold'
                        : 'bg-white border-gray-200 text-gray-600 hover:border-blue-400 hover:text-blue-600',
                  )}
                  style={!disponible ? { color: 'var(--text-3)', opacity: 0.35 } : undefined}
                >
                  {MESES_ABREV[mes]}
                </button>
              );
            })}
          </div>

          {/* Aviso de selección fuera de la pestaña visible. Línea propia, no
              comparte fila con los botones, para que el pie no se mueva. */}
          {anioDelAviso && (
            <button
              type="button"
              onClick={() => setAnioActivo(anioDelAviso)}
              className="mt-2.5 w-full text-left text-[10.5px] font-semibold text-blue-600 dark:text-blue-400"
            >
              {enOtrosAnios.length === 1
                ? `1 mes elegido en ${anioDelAviso} ›`
                : `${enOtrosAnios.length} meses elegidos en otros años ›`}
            </button>
          )}

          <div className="flex items-center gap-2 mt-2.5 pt-2.5" style={{ borderTop: '1px solid var(--border)' }}>
            <button
              type="button"
              onClick={seleccionarTodoElAnio}
              className="flex-1 text-[11px] font-medium rounded-lg px-2 py-1.5 border border-gray-200 hover:border-blue-400 hover:text-blue-600 transition-colors"
              style={{ color: 'var(--text-2)' }}
            >
              Todo el año
            </button>
            <button
              type="button"
              disabled={selected.size === 0}
              onClick={() => onChange(new Set())}
              className="flex-1 text-[11px] font-medium rounded-lg px-2 py-1.5 border border-gray-200 enabled:hover:border-red-400 enabled:hover:text-red-500 disabled:opacity-40 disabled:cursor-default transition-colors"
              style={{ color: 'var(--text-2)' }}
            >
              Limpiar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
