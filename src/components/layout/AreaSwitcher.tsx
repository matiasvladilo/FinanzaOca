'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChartNoAxesCombined, Check, ClipboardList } from 'lucide-react';
import { RECORDS_PATH } from '@/lib/area-navigation';

const itemClass = 'flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] font-semibold leading-snug';
const focusClass = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-navy)]';
const dialogButton = 'min-h-11 rounded-lg px-4 text-[13px] font-semibold ' + focusClass;

export default function AreaSwitcher({ inRecords, analysisHref }: {
  inRecords: boolean;
  analysisHref: string;
}) {
  const router = useRouter();
  // El aviso se mostraba con window.confirm. Al ser un diálogo del navegador y
  // no de la página, un navegador embebido puede responderlo solo y cancelar el
  // cambio de área sin que nadie lo haya pedido. Este vive en el documento.
  const [confirming, setConfirming] = useState(false);
  const trigger = useRef<HTMLAnchorElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!confirming) return;
    confirmButton.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setConfirming(false);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [confirming]);

  function dismiss() {
    setConfirming(false);
    trigger.current?.focus();
  }

  const options = [
    { label: 'Ingreso de registros', href: RECORDS_PATH, icon: ClipboardList, current: inRecords },
    { label: 'Análisis financiero', href: analysisHref, icon: ChartNoAxesCombined, current: !inRecords },
  ];

  return (
    <>
      <nav aria-label="Áreas de trabajo" className="grid grid-cols-2 gap-1.5 md:grid-cols-1">
        {options.map(({ label, href, icon: Icon, current }) => {
          const content = <><Icon aria-hidden="true" className="size-4 shrink-0" />{label}</>;
          if (current) {
            return (
              <span key={href} aria-current="true" className={itemClass + ' bg-[var(--active-bg)] text-[var(--active-text)]'}>
                {content}
                <Check aria-hidden="true" className="ml-auto size-3.5 shrink-0" />
              </span>
            );
          }

          const warns = href === RECORDS_PATH;
          return (
            <Link
              key={href}
              href={href}
              prefetch={false}
              ref={warns ? trigger : undefined}
              className={itemClass + ' ' + focusClass + ' text-[var(--brand-navy)] hover:bg-[var(--hover)]'}
              onClick={warns ? (event) => {
                event.preventDefault();
                setConfirming(true);
              } : undefined}
            >
              {content}
            </Link>
          );
        })}
      </nav>

      {/* Va al body a propósito: la barra inferior de navegación usa
          `will-change: transform`, que crea bloque contenedor y encerraría este
          overlay «fijo» dentro de esa franja en vez de cubrir la pantalla. */}
      {confirming && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="area-switch-title" aria-describedby="area-switch-description"
            className="w-full max-w-sm rounded-2xl bg-[var(--card)] p-5 shadow-xl">
            <h2 id="area-switch-title" className="text-[15px] font-bold text-[var(--brand-navy)]">Cambiar de área</h2>
            <p id="area-switch-description" className="mt-2 text-[13px] text-[var(--text-2)]">
              Al cambiar de área, algunos filtros de análisis pueden restablecerse.
            </p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={dismiss}
                className={dialogButton + ' border border-[var(--border-2)] text-[var(--brand-navy)] hover:bg-[var(--hover)]'}>
                Cancelar
              </button>
              <button type="button" ref={confirmButton} onClick={() => { setConfirming(false); router.push(RECORDS_PATH); }}
                className={dialogButton + ' bg-[var(--brand-navy)] text-white hover:bg-[var(--brand-navy-dark)]'}>
                Continuar
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
