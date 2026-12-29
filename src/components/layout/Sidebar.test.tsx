import { render, screen, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth';
import Sidebar from './Sidebar';

const { navigation } = vi.hoisted(() => ({ navigation: { pathname: '/' } }));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({}),
}));

const admin: SessionUser = { username: 'admin-prueba', role: 'admin' };
const local: SessionUser = { username: 'local-prueba', role: 'local', sucursal: 'Bilbao' };

test('ofrece el cambio a registros desde el análisis en escritorio y móvil', () => {
  navigation.pathname = '/';
  render(<Sidebar user={admin} />);
  const selectors = screen.getAllByRole('navigation', { name: 'Áreas de trabajo' });
  expect(selectors).toHaveLength(2);
  for (const selector of selectors) {
    expect(within(selector).getByText('Análisis financiero')).toHaveAttribute('aria-current', 'true');
    expect(within(selector).getByRole('link', { name: 'Ingreso de registros' })).toHaveAttribute('href', '/registros');
  }
});

test('desde registros el local vuelve a Ventas y ve el área activa', () => {
  navigation.pathname = '/registros';
  render(<Sidebar user={local} />);
  const selectors = screen.getAllByRole('navigation', { name: 'Áreas de trabajo' });
  expect(selectors).toHaveLength(2);
  for (const selector of selectors) {
    expect(within(selector).getByText('Ingreso de registros')).toHaveAttribute('aria-current', 'true');
    expect(within(selector).getByRole('link', { name: 'Análisis financiero' })).toHaveAttribute('href', '/ventas');
  }
  expect(screen.queryByRole('link', { name: 'Factor Índice' })).not.toBeInTheDocument();
});

test('el rol heredado conserva el menú financiero sin selector de áreas', () => {
  navigation.pathname = '/';
  render(<Sidebar user={{ username: 'usuario-prueba', role: 'usuario' }} />);
  expect(screen.queryByRole('navigation', { name: 'Áreas de trabajo' })).not.toBeInTheDocument();
  expect(screen.getAllByRole('link', { name: 'Ventas' })).toHaveLength(2);
});
