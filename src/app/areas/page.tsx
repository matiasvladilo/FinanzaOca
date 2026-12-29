import Link from 'next/link';
import { ArrowRight, ChartNoAxesCombined, ClipboardList } from 'lucide-react';
import Header from '@/components/layout/Header';
import LogoutButton from '@/components/layout/LogoutButton';
import { financePath, RECORDS_PATH } from '@/lib/area-navigation';
import { requireAreaSession } from '@/lib/session-page';

export const metadata = { title: 'Áreas de trabajo | FinanzasOca' };

export default async function AreasPage() {
  const user = await requireAreaSession();
  const areas = [
    {
      title: 'Ingreso de registros',
      description: 'Facturas, traspasos financieros, cierre de caja, merma e historial.',
      icon: ClipboardList,
      href: RECORDS_PATH,
    },
    {
      title: 'Análisis financiero',
      description: user.role === 'local'
        ? 'Consulta las ventas y los indicadores de tu sucursal.'
        : 'Consulta ventas, gastos, indicadores e informes de las sucursales.',
      icon: ChartNoAxesCombined,
      href: financePath(user.role),
    },
  ];

  return (
    <>
      <Header />
      <main className="mx-auto w-full max-w-4xl px-4 pb-12 pt-8 sm:px-6 sm:pt-14">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold tracking-tight sm:text-[28px]">Elige un área de trabajo</h1>
          <LogoutButton />
        </div>
        <ul className="grid gap-4 sm:grid-cols-2">
          {areas.map(({ title, description, icon: Icon, href }) => (
            <li key={href} className="min-w-0">
              <Link
                href={href}
                prefetch={false}
                className="group flex h-full flex-col rounded-2xl border border-[var(--border-2)] bg-[var(--card)] p-5 shadow-[var(--card-shadow)] hover:border-[var(--brand-navy-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-navy)] sm:p-6"
              >
                <span className="mb-4 grid size-11 place-items-center rounded-xl bg-[var(--active-bg)] text-[var(--brand-navy)]">
                  <Icon aria-hidden="true" className="size-5" />
                </span>
                <h2 className="text-lg font-bold">{title}</h2>
                <p className="mb-4 mt-1 text-sm leading-relaxed text-[var(--text-2)]">{description}</p>
                <span aria-hidden="true" className="mt-auto flex items-center gap-2 text-sm font-semibold text-[var(--brand-navy)] group-hover:underline">
                  Entrar <ArrowRight className="size-4" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
