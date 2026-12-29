import { ClipboardList, History, Inbox, X } from 'lucide-react';
import React, { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import InvoiceHistory from './InvoiceHistory';
import { type InvoiceScope } from './invoice-ui';

const tabs = [
  { name: 'pending', label: 'Por revisar', icon: Inbox },
  { name: 'history', label: 'Historial', icon: History },
] as const;
type Tab = typeof tabs[number]['name'];

export default function InvoiceReviewDialog({ open, scope, revision, close, onInvoiceChanged }: {
  open: boolean;
  scope: InvoiceScope;
  revision: number;
  close: () => void;
  onInvoiceChanged: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const tabButtons = useRef<Partial<Record<Tab, HTMLButtonElement>>>({});
  const [view, setView] = useState<Tab>(scope.role === 'admin' ? 'pending' : 'history');

  useEffect(() => {
    const element = dialog.current;
    if (!open || !element) return;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = 'hidden';
    element.showModal();
    element.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus();

    return () => {
      root.style.overflow = overflow;
      if (element.open) element.close();
    };
  }, [open]);

  function dismiss() {
    dialog.current?.close();
    close();
  }

  function navigateTabs(event: KeyboardEvent<HTMLButtonElement>) {
    let next: Tab;
    switch (event.key) {
      case 'Home': next = 'pending'; break;
      case 'End': next = 'history'; break;
      case 'ArrowLeft':
      case 'ArrowRight': next = view === 'pending' ? 'history' : 'pending'; break;
      default: return;
    }
    event.preventDefault();
    setView(next);
    tabButtons.current[next]?.focus();
  }

  return (
    <dialog ref={dialog} aria-labelledby={`${id}-title`}
      onCancel={(event) => { event.preventDefault(); dismiss(); }}
      className="fixed inset-0 m-auto h-dvh max-h-none w-full max-w-none overflow-hidden bg-[var(--card)] text-[var(--text)] backdrop:bg-slate-950/55 sm:h-[calc(100dvh_-_2rem)] sm:max-h-[52rem] sm:w-[calc(100%_-_2rem)] sm:max-w-6xl sm:rounded-2xl sm:shadow-2xl">
      <div className="flex h-full min-h-0 flex-col">
        <header className="flex shrink-0 items-center justify-between gap-3 bg-[var(--brand-navy)] px-4 py-3 text-white sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <ClipboardList aria-hidden="true" className="size-5 shrink-0" />
            <h2 id={`${id}-title`} className="text-base font-bold sm:text-lg">Revisar facturas</h2>
          </div>
          <button type="button" onClick={dismiss} aria-label="Cerrar revisión de facturas"
            className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
            <X aria-hidden="true" className="size-5" />
          </button>
        </header>
        <div role="tablist" aria-label="Vistas de facturas"
          className="flex shrink-0 gap-1 border-b border-[var(--border)] px-3 pt-1 sm:gap-3 sm:px-6">
          {tabs.map(({ name, label, icon: Icon }) => (
            <button key={name} type="button" role="tab" id={`${id}-${name}-tab`}
              ref={(element) => { if (element) tabButtons.current[name] = element; }}
              aria-controls={`${id}-${name}-panel`} aria-selected={view === name} tabIndex={view === name ? 0 : -1}
              onClick={() => setView(name)} onKeyDown={navigateTabs}
              className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-t-md border-b-2 border-transparent px-3 text-sm font-semibold text-[var(--text-2)] hover:bg-[var(--hover)] aria-selected:border-[var(--brand-navy)] aria-selected:bg-[var(--active-bg)] aria-selected:text-[var(--brand-navy)] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[var(--brand-navy)]">
              <Icon aria-hidden="true" className="size-4" />{label}
            </button>
          ))}
        </div>
        {tabs.map(({ name }) => (
          <div key={name} role="tabpanel" id={`${id}-${name}-panel`} aria-labelledby={`${id}-${name}-tab`}
            hidden={view !== name} className={view === name ? 'flex min-h-0 flex-1 flex-col' : undefined}>
            <InvoiceHistory active={open && view === name} scope={scope} revision={revision} pending={name === 'pending'}
              onInvoiceChanged={onInvoiceChanged} />
          </div>
        ))}
      </div>
    </dialog>
  );
}
