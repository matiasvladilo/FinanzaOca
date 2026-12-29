import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import CatalogoSelect from './CatalogoSelect';

afterEach(() => vi.unstubAllGlobals());

function mockCatalogo(entradas: { id: string; valor: string; estado: string; fusionadoEn?: string }[]) {
  const fetchMock = vi.fn(async (_url: string, options?: RequestInit) => (options?.method === 'POST'
    ? Response.json({ ok: true }, { status: 201 })
    : Response.json({ entradas })));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const proveedor = { id: '1', valor: 'Molinos del Sur', estado: 'aprobado' };

/** La lista solo existe cuando está abierta: el campo la abre al enfocarse. */
function opciones() {
  return screen.queryAllByRole('option').map((o) => o.textContent?.replace(/\s*pendiente$/, '') ?? '');
}

async function abrir(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByLabelText('Proveedor o emisor'));
  await waitFor(() => expect(opciones().length).toBeGreaterThan(0));
}

function esperarCatalogo() {
  return waitFor(() => expect(fetch).toHaveBeenCalled());
}

test('ofrece las entradas aprobadas y pendientes, nunca las descartadas', async () => {
  mockCatalogo([
    proveedor,
    { id: '2', valor: 'Lácteos del Valle', estado: 'pendiente' },
    { id: '3', valor: 'molinos sur', estado: 'descartado' },
  ]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);

  await abrir(user);
  expect(opciones()).toEqual(['Molinos del Sur', 'Lácteos del Valle']);
});

test('ofrece agregar al catálogo solo cuando el texto no coincide', async () => {
  mockCatalogo([proveedor]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);
  await esperarCatalogo();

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
  await esperarCatalogo();

  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Panificadora   Nueva');
  await user.click(screen.getByRole('button', { name: /Agregar al catálogo/ }));

  const post = fetchMock.mock.calls.find(([, options]) => options?.method === 'POST');
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({ catalogo: 'proveedor', valor: 'Panificadora Nueva' });
  expect(await screen.findByText(/queda pendiente de revisión/i)).toBeInTheDocument();
});

test('en un catálogo solo de administración avisa que quedó agregado, sin revisión', async () => {
  mockCatalogo([]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="categoria_gasto_fijo" name="categoria" label="Categoría" />);
  await esperarCatalogo();

  await user.type(screen.getByLabelText('Categoría'), 'ARRIENDO');
  await user.click(screen.getByRole('button', { name: /Agregar al catálogo/ }));

  expect(await screen.findByRole('status')).toHaveTextContent('Se agregó al catálogo.');
  expect(screen.queryByText(/pendiente de revisión/i)).not.toBeInTheDocument();
});

test('la comparación ignora mayúsculas y espacios repetidos', async () => {
  mockCatalogo([proveedor]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);
  await esperarCatalogo();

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
  await esperarCatalogo();

  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Molinos del Sur');
  const datos = new FormData(screen.getByTestId('formulario') as HTMLFormElement);
  expect(datos.get('proveedor')).toBe('Molinos del Sur');
});

test('muestra todas las opciones al abrir y las filtra al escribir', async () => {
  mockCatalogo([
    proveedor,
    { id: '2', valor: 'Café Marley', estado: 'aprobado' },
    { id: '3', valor: 'Lácteos del Valle', estado: 'aprobado' },
  ]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);

  await abrir(user);
  expect(opciones()).toHaveLength(3);

  // Buscar por una parte del nombre, no solo por el principio.
  await user.type(screen.getByLabelText('Proveedor o emisor'), 'marley');
  expect(opciones()).toEqual(['Café Marley']);
});

test('la lista se recorre sin empujar el formulario', async () => {
  mockCatalogo([proveedor]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);
  await abrir(user);

  const lista = screen.getByRole('listbox');
  expect(lista.className).toMatch(/overflow-y-auto/);
  expect(lista.className).toMatch(/max-h-/);
  expect(lista.className).toMatch(/absolute/);
});

test('se elige una opción con el teclado sin enviar el formulario', async () => {
  mockCatalogo([proveedor, { id: '2', valor: 'Café Marley', estado: 'aprobado' }]);
  const enviar = vi.fn((e: React.FormEvent) => e.preventDefault());
  const user = userEvent.setup();
  render(
    <form data-testid="formulario" onSubmit={enviar}>
      <CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />
    </form>,
  );
  await abrir(user);

  await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
  expect(screen.getByLabelText('Proveedor o emisor')).toHaveValue('Café Marley');
  expect(enviar).not.toHaveBeenCalled();
  const datos = new FormData(screen.getByTestId('formulario') as HTMLFormElement);
  expect(datos.get('proveedor')).toBe('Café Marley');
});

test('Escape cierra la lista y deja lo escrito', async () => {
  mockCatalogo([proveedor]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);
  await abrir(user);

  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Molinos');
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Proveedor o emisor')).toHaveValue('Molinos');
});

test('form.reset() limpia el campo y cierra la lista', async () => {
  mockCatalogo([proveedor]);
  const user = userEvent.setup();
  render(
    <form data-testid="formulario">
      <CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />
    </form>,
  );
  await abrir(user);
  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Molinos del Sur');

  (screen.getByTestId('formulario') as HTMLFormElement).reset();
  await waitFor(() => expect(screen.getByLabelText('Proveedor o emisor')).toHaveValue(''));
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Agregar al catálogo/ })).not.toBeInTheDocument();
});

test('avisa cuando una entrada todavía está pendiente de revisión', async () => {
  mockCatalogo([proveedor, { id: '2', valor: 'Panificadora Nueva', estado: 'pendiente' }]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);
  await abrir(user);

  const pendiente = screen.getAllByRole('option').find((o) => /Panificadora Nueva/.test(o.textContent ?? ''));
  expect(pendiente?.textContent).toMatch(/pendiente/);
});

test('no ofrece crear lo que ya existe con otra tilde o en plural', async () => {
  mockCatalogo([
    { id: '1', valor: 'Produccion', estado: 'aprobado' },
    { id: '2', valor: 'PALTA', estado: 'aprobado' },
  ]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);
  await esperarCatalogo();

  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Producción');
  expect(screen.queryByRole('button', { name: /Agregar al catálogo/ })).not.toBeInTheDocument();
  expect(screen.getByText(/Ya existe como/)).toBeInTheDocument();

  await user.clear(screen.getByLabelText('Proveedor o emisor'));
  await user.type(screen.getByLabelText('Proveedor o emisor'), 'paltas');
  expect(screen.getByRole('button', { name: 'PALTA' })).toBeInTheDocument();
});

test('el aviso de equivalencia deja elegir la entrada que ya está', async () => {
  mockCatalogo([{ id: '1', valor: 'PALTA', estado: 'aprobado' }]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);
  await esperarCatalogo();

  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Paltas');
  await user.click(screen.getByRole('button', { name: 'PALTA' }));
  expect(screen.getByLabelText('Proveedor o emisor')).toHaveValue('PALTA');
  expect(screen.queryByText(/Ya existe como/)).not.toBeInTheDocument();
});

test('un nombre realmente nuevo sigue ofreciendo el alta', async () => {
  mockCatalogo([{ id: '1', valor: 'PALTA', estado: 'aprobado' }]);
  const user = userEvent.setup();
  render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);
  await esperarCatalogo();

  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Molinos del Sur');
  expect(screen.getByRole('button', { name: /Agregar al catálogo/ })).toBeInTheDocument();
  expect(screen.queryByText(/Ya existe como/)).not.toBeInTheDocument();
});

test('pide los productos del tipo elegido y recarga al cambiarlo', async () => {
  const fetchMock = mockCatalogo([{ id: '1', valor: 'Tomate', estado: 'aprobado' }]);
  const { rerender } = render(
    <CatalogoSelect catalogo="producto_merma" name="producto" label="Producto o descripción" filtrarPorTipo="Verdura" />,
  );
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  const consultas = () => fetchMock.mock.calls.map(([url]) => String(url));
  expect(consultas().some((u) => u.includes('catalogo=producto_merma') && u.includes('tipo=Verdura'))).toBe(true);

  rerender(
    <CatalogoSelect catalogo="producto_merma" name="producto" label="Producto o descripción" filtrarPorTipo="Produccion" />,
  );
  await waitFor(() => expect(consultas().some((u) => u.includes('tipo=Produccion'))).toBe(true));
});

test('sin tipo elegido no acota la consulta', async () => {
  const fetchMock = mockCatalogo([{ id: '1', valor: 'Tomate', estado: 'aprobado' }]);
  render(<CatalogoSelect catalogo="producto_merma" name="producto" label="Producto o descripción" filtrarPorTipo="  " />);
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(fetchMock.mock.calls.every(([url]) => !String(url).includes('tipo='))).toBe(true);
});

test('oculta un proveedor inactivo y su alias al ingresar, pero lo sugiere en el historial', async () => {
  mockCatalogo([
    proveedor,
    { id: '2', valor: 'Harinas del Valle', estado: 'inactivo' },
    { id: '3', valor: 'Harinas Viejas', estado: 'descartado', fusionadoEn: '2' },
  ]);
  const user = userEvent.setup();
  const { rerender } = render(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" />);
  await abrir(user);
  expect(opciones()).toEqual(['Molinos del Sur']);
  for (const nombre of ['Harinas del Valle', 'Harinas Viejas']) {
    await user.clear(screen.getByLabelText('Proveedor o emisor'));
    await user.type(screen.getByLabelText('Proveedor o emisor'), nombre);
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Agregar al catálogo|Harinas del Valle/ })).not.toBeInTheDocument();
  }
  rerender(<CatalogoSelect catalogo="proveedor" name="proveedor" label="Proveedor o emisor" soloSugerencias />);
  await user.clear(screen.getByLabelText('Proveedor o emisor'));
  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Valle');
  expect(await screen.findByRole('option', { name: /Harinas del Valle/ })).toBeInTheDocument();
});
