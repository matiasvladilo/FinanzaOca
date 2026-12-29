import { render, screen } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import RegistrosPage from '../page';
import AdministracionPage from './page';

const session = vi.hoisted(() => vi.fn());
vi.mock('@/lib/session-page', () => ({ requireAreaSession: session }));
vi.mock('next/navigation', async (original) => ({
  ...await original<typeof import('next/navigation')>(),
  useRouter: () => ({}),
}));

beforeEach(() => session.mockReset());

test('destaca el acceso al panel como primera opción del menú de administración', async () => {
  session.mockResolvedValue({ role: 'admin', username: 'admin-prueba' });
  render(await RegistrosPage());

  const firstModule = screen.getAllByRole('link').find((link) => link.getAttribute('href')?.startsWith('/registros/'));
  expect(firstModule).toHaveAttribute('href', '/registros/administracion');
  expect(firstModule).toHaveAccessibleName('Panel de administración');
});

test('un usuario local no recibe el enlace al panel y vuelve a Ingreso de registros al entrar por URL', async () => {
  session.mockResolvedValue({ role: 'local', username: 'local-prueba', sucursal: 'bilbao' });
  render(await RegistrosPage());

  expect(screen.queryByRole('link', { name: 'Panel de administración' })).toBeNull();
  await expect(AdministracionPage()).rejects.toMatchObject({ digest: expect.stringContaining(';/registros;') });
});
