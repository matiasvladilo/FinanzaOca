'use client';

import { useRouter } from 'next/navigation';
import { LogOut } from 'lucide-react';

export default function LogoutButton({ iconOnly = false }: { iconOnly?: boolean }) {
  const router = useRouter();

  async function logout() {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      router.replace('/login');
      router.refresh();
    }
  }

  return (
    <button
      type="button"
      onClick={logout}
      aria-label={iconOnly ? 'Cerrar sesión' : undefined}
      title={iconOnly ? 'Cerrar sesión' : undefined}
      className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-lg px-2.5 text-[13px] font-medium text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--brand-navy)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-navy)]"
    >
      <LogOut aria-hidden="true" className="size-4" />
      {!iconOnly && 'Cerrar sesión'}
    </button>
  );
}
