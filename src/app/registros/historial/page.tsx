import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import Header from '@/components/layout/Header';
import LogoutButton from '@/components/layout/LogoutButton';
import { RECORDS_PATH } from '@/lib/area-navigation';
import { getRecordsActor } from '@/lib/gestion-locales/authorization';
import { historyModules } from '@/lib/gestion-locales/history-contract';
import { recordsUuid } from '@/lib/gestion-locales/records-api';
import { requireAreaSession } from '@/lib/session-page';
import { focusClass, panelClass } from '../facturas/invoice-ui';
import HistoryWorkspace from './HistoryWorkspace';

export const metadata = { title: 'Historial | FinanzasOca' };

export default async function HistoryPage({ searchParams }: {
  searchParams: Promise<{ modulo?: string | string[]; registro?: string | string[] }>;
}) {
  const [session, params] = await Promise.all([requireAreaSession(), searchParams]);
  const actor = getRecordsActor(session);
  const modulo = typeof params.modulo === 'string' && Object.hasOwn(historyModules, params.modulo) ? params.modulo : '';
  const registro = typeof params.registro === 'string' && recordsUuid.test(params.registro)
    ? params.registro.toLowerCase() : '';
  return (
    <>
      <Header />
      <main>
        <div className="border-b border-[var(--border)] bg-[var(--card)]">
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-3 sm:px-6">
            <div className="min-w-0">
              <Link href={RECORDS_PATH} prefetch={false} className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg pr-2 text-[13px] font-semibold text-[var(--brand-navy)] hover:underline ${focusClass}`}>
                <ArrowLeft aria-hidden="true" className="size-4 shrink-0" /> Ingreso de registros
              </Link>
              <h1 className="text-base font-bold sm:text-lg">Historial</h1>
            </div>
            <div className="flex max-w-full items-center gap-2">
              <span className="rounded-full bg-[var(--active-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--active-text)]">
                Ambiente de pruebas · Datos ficticios
              </span>
              <div className="md:hidden"><LogoutButton iconOnly /></div>
            </div>
          </div>
        </div>
        <div className="mx-auto w-full max-w-6xl px-3 py-4 sm:px-6 sm:py-5">
          {actor ? (
            <HistoryWorkspace key={modulo + ':' + registro} scope={actor} initialModule={modulo} initialRecord={registro} />
          ) : (
            <p className={`${panelClass} p-4 text-sm text-[var(--risk-text)]`}>
              Tu cuenta no tiene una sucursal habilitada para consultar el historial.
            </p>
          )}
        </div>
      </main>
    </>
  );
}
