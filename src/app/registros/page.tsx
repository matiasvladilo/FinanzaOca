import Link from 'next/link';
import { ArrowRight, ArrowRightLeft, ClipboardList, FileText, History, ShieldCheck, Store, Tags, Trash2, Wallet } from 'lucide-react';
import Header from '@/components/layout/Header';
import LogoutButton from '@/components/layout/LogoutButton';
import { getSucursalConfig } from '@/config/sucursales';
import { requireAreaSession } from '@/lib/session-page';

export const metadata = { title: 'Ingreso de registros | FinanzasOca' };

const modules = [
  { id: 'facturas', title: 'Facturas', icon: FileText, description: 'Registra y consulta facturas por sucursal.' },
  { id: 'traspasos', title: 'Traspasos financieros', icon: ArrowRightLeft, description: 'Redistribuye y revisa gastos entre sucursales.' },
  { id: 'cierre-caja', title: 'Cierre de caja', icon: ClipboardList, description: 'Registra las ventas del día y consulta los cierres por sucursal.' },
  { id: 'merma', title: 'Merma', icon: Trash2, description: 'Registra mermas y consulta sus ajustes por sucursal.' },
  { id: 'historial', title: 'Historial', icon: History, description: 'Consulta los cambios, motivos y usuarios que los registraron.' },
];

const administration = { id: 'administracion', title: 'Panel de administración', icon: ShieldCheck, description: 'Revisa solicitudes y gestiona los registros de todas las sucursales.' };
const gastosFijos = { id: 'gastos-fijos', title: 'Gastos fijos', icon: Wallet, description: 'Carga los gastos fijos del mes por local y el gasto indirecto.' };
const catalogs = { id: 'catalogos', title: 'Catálogos', icon: Tags, description: 'Aprueba, descarta o fusiona los valores que proponen los locales.' };

export default async function RegistrosPage() {
  const user = await requireAreaSession();
  const links = user.role === 'admin' ? [administration, ...modules, gastosFijos, catalogs] : modules;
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
        <ul className="space-y-4">
          {links.map(({ id, title, description, icon: Icon }) => (
            <li key={id}>
              <Link
                href={`/registros/${id}`}
                prefetch={false}
                aria-labelledby={`registros-${id}-titulo`}
                aria-describedby={`registros-${id}-descripcion`}
                className="flex min-h-11 items-center gap-3 rounded-2xl border border-[var(--border-2)] bg-[var(--card)] p-4 shadow-[var(--card-shadow)] hover:border-[var(--brand-navy-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-navy)] sm:p-6"
              >
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--active-bg)] text-[var(--brand-navy)]">
                  <Icon aria-hidden="true" className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 id={`registros-${id}-titulo`} className="text-base font-bold">{title}</h2>
                  <p id={`registros-${id}-descripcion`} className="mt-0.5 text-sm text-[var(--text-2)]">{description}</p>
                </div>
                <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-[var(--brand-navy)]" />
              </Link>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
