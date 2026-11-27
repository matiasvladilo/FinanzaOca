import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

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
