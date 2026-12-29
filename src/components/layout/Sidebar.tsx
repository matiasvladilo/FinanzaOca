'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { SessionUser } from '@/lib/auth';
import { AREAS_PATH, canChooseArea, financePath, isRecordsPath } from '@/lib/area-navigation';
import AreaSwitcher from './AreaSwitcher';
import LogoutButton from './LogoutButton';
import {
  LayoutDashboard, TrendingUp,
  Trash2, Gauge, BarChart3, Factory, FileText, Truck,
} from 'lucide-react';

const navItems = [
  { label: 'Dashboard',     href: '/',              icon: LayoutDashboard },
  { label: 'Factor Índice', href: '/factor-indice', icon: Gauge },
  { label: 'Ventas',        href: '/ventas',         icon: TrendingUp },
  // "Productos" ya no es una sección propia: vive como solapa dentro de Producción,
  // que es donde estaban los mismos datos de ConectOca duplicados.
  { label: 'Merma',         href: '/merma',          icon: Trash2 },
  { label: 'Producción',    href: '/produccion',     icon: Factory },
  { label: 'Distribuidora', href: '/distribuidora',  icon: Truck },
  // Eventos oculto del nav a propósito: la sección todavía no está desarrollada.
  // La ruta /eventos sigue viva, sólo no se linkea desde acá.
  { label: 'Informes',      href: '/informes',       icon: FileText },
];

export default function Sidebar({ user }: { user: Pick<SessionUser, 'username' | 'role' | 'sucursal'> | null }) {
  const pathname = usePathname();
  if (!user || pathname === '/login' || pathname === AREAS_PATH) return null;

  const isActive = (href: string) => pathname === href;
  const inRecords = isRecordsPath(pathname);
  const showAreaSwitcher = canChooseArea(user);
  const areaSwitcher = showAreaSwitcher && (
    <AreaSwitcher inRecords={inRecords} analysisHref={financePath(user.role)} />
  );
  const visibleNavItems = user.role === 'local'
    ? navItems.filter(i => i.href === '/ventas')
    : user.role === 'produccion'
    ? navItems.filter(i => i.href === '/produccion')
    : navItems;

  return (
    <>
      {/* ── Desktop sidebar (md+) ─────────────────────────────────────────── */}
      <aside
        className="fixed left-0 top-0 h-screen w-[200px] flex-col z-40 shadow-sm border-r transition-colors hidden md:flex"
        style={{ background: 'var(--sidebar-bg)', borderColor: 'var(--sidebar-border)' }}
      >
        {/* Logo */}
        <div className="px-5 py-5 border-b" style={{ borderColor: 'var(--sidebar-border)' }}>
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: 'var(--active-bg)' }}>
              <BarChart3 className="w-4 h-4" style={{ color: 'var(--active-text)' }} />
            </div>
            <div>
              <p className="text-[13px] font-bold leading-tight" style={{ color: 'var(--text)' }}>Admin Panel</p>
              <p className="text-[10px] leading-tight" style={{ color: 'var(--text-3)' }}>FinanzasOca</p>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {showAreaSwitcher && (
            <div className="border-b border-[var(--sidebar-border)] p-3">{areaSwitcher}</div>
          )}
          {!inRecords && (
            <nav aria-label="Secciones de análisis" className="space-y-1 px-3 py-4">
              {visibleNavItems.map(({ label, href, icon: Icon }) => {
                const active = isActive(href);
                return (
                  <Link
                    key={href}
                    href={href}
                    className="flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-medium transition-all duration-150"
                    style={active
                      ? { background: 'var(--active-bg)', color: 'var(--active-text)' }
                      : { color: 'var(--text-3)' }}
                    onMouseEnter={e => { if (!active) { e.currentTarget.style.background = 'var(--hover)'; e.currentTarget.style.color = 'var(--text)'; } }}
                    onMouseLeave={e => { if (!active) { e.currentTarget.style.background = ''; e.currentTarget.style.color = 'var(--text-3)'; } }}
                  >
                    <Icon className="w-4 h-4 flex-shrink-0" style={{ color: active ? 'var(--active-text)' : 'var(--text-3)' }} />
                    {label}
                  </Link>
                );
              })}
            </nav>
          )}
        </div>

        {/* User */}
        <div className="px-4 py-4 border-t" style={{ borderColor: 'var(--sidebar-border)' }}>
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-orange-400 flex items-center justify-center text-white text-xs font-bold flex-shrink-0">
              {user.username[0]?.toUpperCase() ?? '?'}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[12px] font-semibold truncate" style={{ color: 'var(--text)' }}>{user.username}</p>
              <p className="text-[10px] truncate" style={{ color: 'var(--text-3)' }}>{user.role}</p>
            </div>
            <LogoutButton iconOnly />
          </div>
        </div>
      </aside>

      {/* ── Mobile bottom navigation (< md) ──────────────────────────────── */}
      <div
        className="fixed bottom-0 left-0 right-0 z-40 md:hidden border-t"
        style={{
          background: 'var(--sidebar-bg)',
          borderColor: 'var(--sidebar-border)',
          WebkitTransform: 'translateZ(0)',
          transform: 'translateZ(0)',
          willChange: 'transform',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        {showAreaSwitcher && (
          <div className="px-3 py-1.5">{areaSwitcher}</div>
        )}
        {!inRecords && (
          <nav aria-label="Secciones de análisis" className="flex overflow-hidden">
            {visibleNavItems.map(({ label, href, icon: Icon }) => {
              const active = isActive(href);
              const shortLabel: Record<string, string> = {
                'Factor Índice': 'Factor',
                'Dashboard': 'Inicio',
                'Producción': 'Produc.',
                'Distribuidora': 'Distrib.',
              };
              return (
                <Link
                  key={href}
                  href={href}
                  className="flex-1 min-w-0 flex flex-col items-center justify-center py-2.5 gap-0.5 transition-colors"
                  style={{ color: active ? 'var(--active-text)' : 'var(--text-3)' }}
                >
                  <Icon className="w-5 h-5 flex-shrink-0" />
                  <span className="text-[8px] font-semibold tracking-wide truncate w-full text-center px-0.5">
                    {shortLabel[label] ?? label}
                  </span>
                </Link>
              );
            })}
          </nav>
        )}
      </div>
    </>
  );
}
