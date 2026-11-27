import Link from 'next/link';
import { ArrowRight, ArrowRightLeft, ClipboardList, FileText, History, Store, Trash2 } from 'lucide-react';
import Header from '@/components/layout/Header';
import LogoutButton from '@/components/layout/LogoutButton';
import { getSucursalConfig } from '@/config/sucursales';
import { requireAreaSession } from '@/lib/session-page';

export const metadata = { title: 'Ingreso de registros | FinanzasOca' };

const modules = [
  { title: 'Merma', icon: Trash2 },
  { title: 'Historial', icon: History },
];

export default async function RegistrosPage() {
  const user = await requireAreaSession();
  const branch = user.role === 'local' ? user.sucursal?.trim() : undefined;
  const scope = branch ? getSucursalConfig(branch).label ?? branch : 'Todas las sucursales';

  return (
    <>
      <Header />
      <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-9">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold tracking-tight">Ingreso de registros</h1>
          <div className="md:hidden"><LogoutButton iconOnly /></div>
        </div>
        <p className="mb-6 flex items-start gap-2 text-sm font-medium text-[var(--text-2)]">
          <Store aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--brand-navy)]" />
          {branch ? `Sucursal asignada: ${scope}` : scope}
        </p>
        <Link
          href="/registros/facturas"
          prefetch={false}
          aria-labelledby="registros-facturas-titulo"
          aria-describedby="registros-facturas-descripcion"
          className="mb-4 flex min-h-11 items-center gap-3 rounded-2xl border border-[var(--border-2)] bg-[var(--card)] p-4 shadow-[var(--card-shadow)] hover:border-[var(--brand-navy-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-navy)] sm:p-6"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--active-bg)] text-[var(--brand-navy)]">
            <FileText aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="registros-facturas-titulo" className="text-base font-bold">Facturas</h2>
            <p id="registros-facturas-descripcion" className="mt-0.5 text-sm text-[var(--text-2)]">Registra y consulta facturas por sucursal.</p>
          </div>
          <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-[var(--brand-navy)]" />
        </Link>
        <Link
          href="/registros/traspasos"
          prefetch={false}
          aria-labelledby="registros-traspasos-titulo"
          aria-describedby="registros-traspasos-descripcion"
          className="mb-4 flex min-h-11 items-center gap-3 rounded-2xl border border-[var(--border-2)] bg-[var(--card)] p-4 shadow-[var(--card-shadow)] hover:border-[var(--brand-navy-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-navy)] sm:p-6"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--active-bg)] text-[var(--brand-navy)]">
            <ArrowRightLeft aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="registros-traspasos-titulo" className="text-base font-bold">Traspasos financieros</h2>
            <p id="registros-traspasos-descripcion" className="mt-0.5 text-sm text-[var(--text-2)]">Redistribuye y revisa gastos entre sucursales.</p>
          </div>
          <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-[var(--brand-navy)]" />
        </Link>
        <Link
          href="/registros/cierre-caja"
          prefetch={false}
          aria-labelledby="registros-cierre-titulo"
          aria-describedby="registros-cierre-descripcion"
          className="mb-4 flex min-h-11 items-center gap-3 rounded-2xl border border-[var(--border-2)] bg-[var(--card)] p-4 shadow-[var(--card-shadow)] hover:border-[var(--brand-navy-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-navy)] sm:p-6"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--active-bg)] text-[var(--brand-navy)]">
            <ClipboardList aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="registros-cierre-titulo" className="text-base font-bold">Cierre de caja</h2>
            <p id="registros-cierre-descripcion" className="mt-0.5 text-sm text-[var(--text-2)]">Registra las ventas del día y consulta los cierres por sucursal.</p>
          </div>
          <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-[var(--brand-navy)]" />
        </Link>
        <section aria-labelledby="registros-modulos" className="rounded-2xl border border-[var(--border-2)] bg-[var(--card)] p-4 shadow-[var(--card-shadow)] sm:p-6">
          <h2 id="registros-modulos" className="text-base font-bold">Módulos en preparación</h2>
          <p className="mb-4 mt-1 text-sm text-[var(--text-2)]">Los formularios y el historial se habilitarán por etapas.</p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {modules.map(({ title, icon: Icon }) => (
              <li key={title} className="flex min-h-11 items-center gap-3 rounded-xl border border-[var(--border-2)] px-3 py-2 text-sm font-medium">
                <Icon aria-hidden="true" className="size-4 shrink-0 text-[var(--brand-navy)]" />
                {title}
              </li>
            ))}
          </ul>
        </section>
      </main>
    </>
  );
}
