import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft, History } from 'lucide-react';
import Header from '@/components/layout/Header';
import LogoutButton from '@/components/layout/LogoutButton';
import { RECORDS_PATH } from '@/lib/area-navigation';
import { getRecordsActor } from '@/lib/gestion-locales/authorization';
import { requireAreaSession } from '@/lib/session-page';
import { focusClass, secondaryButton } from '../facturas/invoice-ui';
import AdminWorkspace from './AdminWorkspace';

export const metadata = { title: 'Panel de administración | FinanzasOca' };

export default async function AdministracionPage() {
  const actor = getRecordsActor(await requireAreaSession());
  if (actor?.role !== 'admin') redirect(RECORDS_PATH);

  return (
    <>
      <Header />
      <main>
        <div className="border-b border-[var(--border)] bg-[var(--card)]">
          <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-6 sm:pb-5">
            <div className="min-w-0">
              <Link href={RECORDS_PATH} prefetch={false} className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg pr-2 text-[13px] font-semibold text-[var(--brand-navy)] hover:underline ${focusClass}`}>
                <ArrowLeft aria-hidden="true" className="size-4 shrink-0" /> Ingreso de registros
              </Link>
              <h1 className="text-xl font-bold tracking-tight sm:text-2xl">Panel de administración</h1>
            </div>
            <div className="flex items-center gap-2">
              <Link href="/registros/historial" prefetch={false} className={`${secondaryButton} inline-flex items-center gap-2`}>
                <History aria-hidden="true" className="size-4" /> Historial general
              </Link>
              <div className="md:hidden"><LogoutButton iconOnly /></div>
            </div>
          </div>
        </div>
        <div className="mx-auto w-full max-w-7xl px-4 py-4 sm:px-6 sm:py-6">
          <AdminWorkspace />
        </div>
      </main>
    </>
  );
}
