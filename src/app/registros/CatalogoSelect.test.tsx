import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import CatalogoSelect from './CatalogoSelect';

afterEach(() => vi.unstubAllGlobals());

function mockCatalogo(entradas: { id: string; valor: string; estado: string }[]) {
  const fetchMock = vi.fn(async (_url: string, options?: RequestInit) => (options?.method === 'POST'
    ? Response.json({ ok: true }, { status: 201 })
    : Response.json({ entradas })));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const proveedor = { id: '1', valor: 'Molinos del Sur', estado: 'aprobado' };

/** Las opciones viven en un <datalist>, que no se renderiza: Testing Library
 *  las trata como ocultas, así que se leen del DOM directamente. */
function opciones() {
  return [...document.querySelectorAll('datalist option')].map((o) => o.getAttribute('value'));
}

function esperarOpciones() {
  return waitFor(() => expect(opciones().length).toBeGreaterThan(0));
}

test('ofrece las entradas aprobadas y pendientes, nunca las descartadas', async () => {
  mockCatalogo([
    proveedor,
    { id: '2', valor: 'Lácteos del Valle', estado: 'pendiente' },
    { id: '3', valor: 'molinos sur', estado: 'descartado' },
  ]);
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);

  await esperarOpciones();
  expect(opciones()).toEqual(['Molinos del Sur', 'Lácteos del Valle']);
});

test('ofrece agregar al catálogo solo cuando el texto no coincide', async () => {
  mockCatalogo([proveedor]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);
  await esperarOpciones();

  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Molinos del Sur');
  expect(screen.queryByRole('button', { name: /Agregar al catálogo/ })).not.toBeInTheDocument();

  await user.clear(screen.getByLabelText('Proveedor o emisor'));
  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Panificadora Nueva');
  expect(screen.getByRole('button', { name: /Agregar al catálogo/ })).toBeInTheDocument();
});

test('agregar envía el valor normalizado y avisa que queda pendiente', async () => {
  const fetchMock = mockCatalogo([proveedor]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);
  await esperarOpciones();

  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Panificadora   Nueva');
  await user.click(screen.getByRole('button', { name: /Agregar al catálogo/ }));

  const post = fetchMock.mock.calls.find(([, options]) => options?.method === 'POST');
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({ catalogo: 'proveedor', valor: 'Panificadora Nueva' });
  expect(await screen.findByText(/queda pendiente de revisión/i)).toBeInTheDocument();
});

test('la comparación ignora mayúsculas y espacios repetidos', async () => {
  mockCatalogo([proveedor]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);
  await esperarOpciones();

  await user.type(screen.getByLabelText('Proveedor o emisor'), '  molinos   DEL sur ');
  expect(screen.queryByRole('button', { name: /Agregar al catálogo/ })).not.toBeInTheDocument();
});

test('el valor viaja en el formulario con el nombre del campo', async () => {
  mockCatalogo([proveedor]);
  const user = userEvent.setup();
  render(
    <form data-testid="formulario">
      <CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />
    </form>,
  );
  await esperarOpciones();

  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Molinos del Sur');
  const datos = new FormData(screen.getByTestId('formulario') as HTMLFormElement);
  expect(datos.get('proveedor')).toBe('Molinos del Sur');
});
