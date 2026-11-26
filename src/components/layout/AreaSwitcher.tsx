'use client';

import Link from 'next/link';
import { ChartNoAxesCombined, Check, ClipboardList } from 'lucide-react';
import { RECORDS_PATH } from '@/lib/area-navigation';

const itemClass = 'flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] font-semibold leading-snug';
const focusClass = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-navy)]';

export default function AreaSwitcher({ inRecords, analysisHref }: {
  inRecords: boolean;
  analysisHref: string;
}) {
  const options = [
    { label: 'Ingreso de registros', href: RECORDS_PATH, icon: ClipboardList, current: inRecords },
    { label: 'Análisis financiero', href: analysisHref, icon: ChartNoAxesCombined, current: !inRecords },
  ];

  return (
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

        return (
          <Link
            key={href}
            href={href}
            prefetch={false}
            className={itemClass + ' ' + focusClass + ' text-[var(--brand-navy)] hover:bg-[var(--hover)]'}
            onNavigate={href === RECORDS_PATH ? (event) => {
              if (!window.confirm('Al cambiar de área, algunos filtros de análisis pueden restablecerse. ¿Continuar?')) {
                event.preventDefault();
              }
            } : undefined}
          >
            {content}
          </Link>
        );
      })}
    </nav>
  );
}
