import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('@/components/layout/Header', () => ({ default: () => null }));
vi.mock('@/components/layout/LogoutButton', () => ({ default: () => null }));
vi.mock('@/lib/session-page', () => ({
  requireAreaSession: async () => ({ username: 'bilbao-prueba', role: 'local', sucursal: 'Bilbao' }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

test('muestra los valores auditados y aplica filtros con un perfil local', async () => {
  const fetchImpl = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      eventos: [{
        id: '123', registroId: '456', modulo: 'merma', sucursal: 'bilbao', destino: null, accion: 'corregir',
        estado: 'registrada', actor: 'admin-prueba', motivo: 'Inventario revisado', referencia: 'Harina',
        anterior: { monto: 1800 }, actual: { monto: 2500 }, fechaHora: '2026-11-27T14:10:00Z',
      }],
    }),
  });
  vi.stubGlobal('fetch', fetchImpl);
  const { default: HistoryWorkspace } = await import('./HistoryWorkspace');
  render(<HistoryWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);

  const user = userEvent.setup();
  expect(await screen.findByText('Harina')).toBeInTheDocument();
  expect(screen.queryByLabelText('Sucursal')).toBeNull();
  expect(screen.queryByRole('option', { name: 'Períodos' })).toBeNull();
  await user.click(screen.getByText('Ver detalle'));
  expect(screen.getByText(/Inventario revisado/)).toBeInTheDocument();
  expect(screen.getByText(/\$1\.800/)).toBeInTheDocument();
  expect(screen.getByText('$2.500')).toBeInTheDocument();

  await user.selectOptions(screen.getByLabelText('Módulo'), 'merma');
  await user.type(screen.getByLabelText('Usuario'), 'admin-prueba');
  await user.click(screen.getByRole('button', { name: 'Aplicar filtros' }));
  await waitFor(() => expect(fetchImpl.mock.lastCall?.[0]).toBe('/api/gestion-locales/historial?modulo=merma&actor=admin-prueba'));
});

test('el enlace de auditoría filtra por módulo y registro hasta limpiar los filtros', async () => {
  const registro = 'a9bb4bc4-58f8-4427-a600-c6cfc19962e0';
  const searchParams = { modulo: 'merma', registro };
  const query = new URLSearchParams(searchParams);
  window.history.replaceState(null, '', '/registros/historial?' + query);

  const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ eventos: [] }) });
  vi.stubGlobal('fetch', fetchImpl);
  const { default: HistoryPage } = await import('./page');
  render(await HistoryPage({ searchParams: Promise.resolve(searchParams) }));

  expect(screen.getByLabelText('Módulo')).toHaveValue('merma');
  expect(screen.getByText('Estás viendo la auditoría de este registro.')).toBeInTheDocument();
  expect(screen.getByText(registro)).toBeInTheDocument();
  expect(fetchImpl).toHaveBeenCalledWith('/api/gestion-locales/historial?' + query, expect.anything());
  await screen.findByText('No hay cambios para esta consulta.');

  await userEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));

  expect(screen.getByLabelText('Módulo')).toHaveValue('');
  expect(screen.queryByText(registro)).toBeNull();
  expect(window.location.search).toBe('');
  expect(fetchImpl.mock.lastCall?.[0]).toBe('/api/gestion-locales/historial');
  await screen.findByText('No hay cambios para esta consulta.');
});
