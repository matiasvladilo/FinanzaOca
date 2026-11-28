import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import CatalogosPanel from './CatalogosPanel';

afterEach(() => vi.unstubAllGlobals());

const entradas = [
  { id: 'a1', catalogo: 'proveedor', valor: 'Molinos del Sur', estado: 'aprobado', fusionadoEn: null, revision: 1, creadoPor: 'admin' },
  { id: 'b2', catalogo: 'proveedor', valor: 'molinos sur sa', estado: 'pendiente', fusionadoEn: null, revision: 1, creadoPor: 'bilbao' },
  { id: 'c3', catalogo: 'proveedor', valor: 'basura', estado: 'descartado', fusionadoEn: 'a1', revision: 2, creadoPor: 'bilbao' },
];

function mockPanel() {
  const fetchMock = vi.fn(async (_url: string, options?: RequestInit) => (options?.method === 'PATCH'
    ? Response.json({ ok: true })
    : Response.json({ entradas })));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

test('muestra las pendientes primero y oculta las descartadas', async () => {
  mockPanel();
  render(<CatalogosPanel />);
  const filas = await screen.findAllByRole('listitem');
  expect(filas).toHaveLength(2);
  expect(filas[0]).toHaveTextContent('molinos sur sa');
  expect(screen.queryByText('basura')).not.toBeInTheDocument();
});

test('aprobar exige motivo y envía la resolución', async () => {
  const fetchMock = mockPanel();
  const user = userEvent.setup();
  render(<CatalogosPanel />);
  await screen.findAllByRole('listitem');

  await user.click(screen.getByRole('button', { name: 'Aprobar molinos sur sa' }));
  await user.click(screen.getByRole('button', { name: 'Confirmar' }));
  expect(await screen.findByText(/Ingresa un motivo/i)).toBeInTheDocument();
  expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'PATCH')).toBe(false);

  await user.type(screen.getByLabelText('Motivo'), 'Proveedor nuevo real');
  await user.click(screen.getByRole('button', { name: 'Confirmar' }));

  const patch = fetchMock.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({
    id: 'b2', estado: 'aprobado', destino: null, motivo: 'Proveedor nuevo real',
  });
});

test('fusionar manda el destino y descarta la entrada', async () => {
  const fetchMock = mockPanel();
  const user = userEvent.setup();
  render(<CatalogosPanel />);
  await screen.findAllByRole('listitem');

  await user.click(screen.getByRole('button', { name: 'Fusionar molinos sur sa' }));
  await user.selectOptions(screen.getByLabelText('Fusionar con'), 'a1');
  await user.type(screen.getByLabelText('Motivo'), 'Mismo proveedor');
  await user.click(screen.getByRole('button', { name: 'Confirmar' }));

  const patch = fetchMock.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({
    id: 'b2', estado: 'descartado', destino: 'a1', motivo: 'Mismo proveedor',
  });
});

test('fusionar exige elegir con cuál', async () => {
  const fetchMock = mockPanel();
  const user = userEvent.setup();
  render(<CatalogosPanel />);
  await screen.findAllByRole('listitem');

  await user.click(screen.getByRole('button', { name: 'Fusionar molinos sur sa' }));
  await user.type(screen.getByLabelText('Motivo'), 'Mismo proveedor');
  await user.click(screen.getByRole('button', { name: 'Confirmar' }));

  expect(await screen.findByText(/Elige con cuál/i)).toBeInTheDocument();
  expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'PATCH')).toBe(false);
});

test('cambiar de catálogo vuelve a consultar', async () => {
  const fetchMock = mockPanel();
  const user = userEvent.setup();
  render(<CatalogosPanel />);
  await screen.findAllByRole('listitem');

  await user.selectOptions(screen.getByLabelText('Catálogo'), 'tipo_merma');
  const urls = fetchMock.mock.calls.map(([url]) => String(url));
  expect(urls[urls.length - 1]).toContain('catalogo=tipo_merma');
});
