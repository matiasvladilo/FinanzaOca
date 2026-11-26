import { ArrowRightLeft, ClipboardList, FileText, History, Store, Trash2 } from 'lucide-react';
import Header from '@/components/layout/Header';
import LogoutButton from '@/components/layout/LogoutButton';
import { getSucursalConfig } from '@/config/sucursales';
import { requireAreaSession } from '@/lib/session-page';

export const metadata = { title: 'Ingreso de registros | FinanzasOca' };

const modules = [
  { title: 'Facturas', icon: FileText },
  { title: 'Traspasos financieros', icon: ArrowRightLeft },
  { title: 'Cierre de caja', icon: ClipboardList },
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
