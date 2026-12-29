import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import type { CatalogoEntrada } from '@/lib/gestion-locales/catalogo-contract';
import CatalogosPanel from './CatalogosPanel';

afterEach(() => vi.unstubAllGlobals());

const entradas = [
  { id: 'a1', catalogo: 'proveedor', valor: 'Molinos del Sur', estado: 'aprobado', fusionadoEn: null, revision: 1, creadoPor: 'admin' },
  { id: 'b2', catalogo: 'proveedor', valor: 'molinos sur sa', estado: 'pendiente', fusionadoEn: null, revision: 1, creadoPor: 'bilbao' },
  { id: 'c3', catalogo: 'proveedor', valor: 'basura', estado: 'descartado', fusionadoEn: 'a1', revision: 2, creadoPor: 'bilbao' },
];

/** Responde según el catálogo pedido: el panel consulta dos cuando muestra
 *  productos, porque los tipos viven en otro. */
function mockApi(porCatalogo: Record<string, Partial<CatalogoEntrada>[]>) {
  const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (options?.method === 'PATCH') return Response.json({ ok: true });
    const pedido = new URL(String(url), 'http://x').searchParams.get('catalogo') ?? '';
    return Response.json({
      entradas: (porCatalogo[pedido] ?? []).map((entrada) => ({
        catalogo: pedido, fusionadoEn: null, perteneceA: null, revision: 1, creadoPor: 'admin', ...entrada,
      })),
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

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

test('aprobar envía la resolución sin pedir motivo', async () => {
  const fetchMock = mockPanel();
  const user = userEvent.setup();
  render(<CatalogosPanel />);
  await screen.findAllByRole('listitem');

  await user.click(screen.getByRole('button', { name: 'Aprobar molinos sur sa' }));
  expect(screen.queryByLabelText('Motivo')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Confirmar' }));

  const patch = fetchMock.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({
    id: 'b2', estado: 'aprobado', destino: null,
  });
});

test('fusionar manda el destino y descarta la entrada', async () => {
  const fetchMock = mockPanel();
  const user = userEvent.setup();
  render(<CatalogosPanel />);
  await screen.findAllByRole('listitem');

  await user.click(screen.getByRole('button', { name: 'Fusionar molinos sur sa' }));
  await user.selectOptions(screen.getByLabelText('Fusionar con'), 'a1');
  await user.click(screen.getByRole('button', { name: 'Confirmar' }));

  const patch = fetchMock.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({
    id: 'b2', estado: 'descartado', destino: 'a1',
  });
});

test('fusionar exige elegir con cuál', async () => {
  const fetchMock = mockPanel();
  const user = userEvent.setup();
  render(<CatalogosPanel />);
  await screen.findAllByRole('listitem');

  await user.click(screen.getByRole('button', { name: 'Fusionar molinos sur sa' }));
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

test('muestra el tipo de cada producto y deja asignarlo', async () => {
  const fetchMock = mockApi({
    producto_merma: [
      { id: 'p1', valor: 'Tomate', estado: 'aprobado', perteneceA: 't1' },
      { id: 'p2', valor: 'Otros', estado: 'aprobado', perteneceA: null },
    ],
    tipo_merma: [{ id: 't1', valor: 'Verdura', estado: 'aprobado' }],
  });
  const user = userEvent.setup();
  render(<CatalogosPanel />);
  await user.selectOptions(screen.getByLabelText('Catálogo'), 'producto_merma');

  expect(await screen.findByText(/Verdura/)).toBeInTheDocument();
  expect(screen.getByText(/sin tipo, se ofrece en todos/)).toBeInTheDocument();

  expect(screen.queryByRole('button', { name: /Asignar tipo/ })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Editar Otros' }));
  await user.selectOptions(screen.getByLabelText('Tipo de merma'), 't1');
  await user.click(screen.getByRole('button', { name: 'Guardar' }));

  const patch = fetchMock.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(patch?.[1]?.body)))
    .toMatchObject({ operacion: 'guardar', id: 'p2', perteneceA: 't1' });
});

test('se puede dejar un producto sin tipo para que se ofrezca en todos', async () => {
  const fetchMock = mockApi({
    producto_merma: [{ id: 'p1', valor: 'Tomate', estado: 'aprobado', perteneceA: 't1' }],
    tipo_merma: [{ id: 't1', valor: 'Verdura', estado: 'aprobado' }],
  });
  const user = userEvent.setup();
  render(<CatalogosPanel />);
  await user.selectOptions(screen.getByLabelText('Catálogo'), 'producto_merma');

  await user.click(await screen.findByRole('button', { name: 'Editar Tomate' }));
  expect(screen.getByLabelText('Tipo de merma')).toHaveValue('t1');
  await user.selectOptions(screen.getByLabelText('Tipo de merma'), '');
  await user.click(screen.getByRole('button', { name: 'Guardar' }));

  const patch = fetchMock.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(patch?.[1]?.body)).perteneceA).toBe(null);
});

test('crea un proveedor aprobado y vuelve a consultar el catálogo activo', async () => {
  const nuevo = { ...entradas[0], id: 'd4', valor: 'Harinas Aurora' };
  let creada = false;
  const fetchMock = vi.fn(async (_url: string, options?: RequestInit) => {
    if (options?.method === 'POST') {
      creada = true;
      return Response.json({ ok: true }, { status: 201 });
    }
    return Response.json({ entradas: creada ? [...entradas, nuevo] : entradas });
  });
  vi.stubGlobal('fetch', fetchMock);
  const user = userEvent.setup();
  render(<CatalogosPanel />);

  await user.click(screen.getByRole('button', { name: 'Nueva entrada' }));
  expect(screen.getByRole('form', { name: 'Nueva entrada' })).toBeInTheDocument();
  expect(screen.getByLabelText('Nombre')).toHaveFocus();
  expect(screen.getByText(/futuras selecciones/i)).toBeInTheDocument();
  expect(screen.getByText(/históricos conservan/i)).toBeInTheDocument();
  await user.type(screen.getByLabelText('Nombre'), 'Harinas Aurora');
  expect(screen.queryByLabelText('Motivo')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Guardar' }));

  const post = fetchMock.mock.calls.find(([, options]) => options?.method === 'POST');
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({
    operacion: 'guardar', catalogo: 'proveedor', valor: 'Harinas Aurora',
  });
  expect(await screen.findByText('Harinas Aurora')).toBeInTheDocument();
  expect(screen.queryByRole('form', { name: 'Nueva entrada' })).toBeNull();
});

test('edita un producto con su revisión y precarga su tipo aprobado', async () => {
  const fetchMock = mockApi({
    producto_merma: [{ id: 'p1', valor: 'Tomate', estado: 'pendiente', perteneceA: 't1', revision: 4 }],
    tipo_merma: [
      { id: 't1', valor: 'Verdura', estado: 'aprobado' },
      { id: 't2', valor: 'Por decidir', estado: 'pendiente' },
    ],
  });
  const user = userEvent.setup();
  render(<CatalogosPanel />);
  await user.selectOptions(screen.getByLabelText('Catálogo'), 'producto_merma');
  await user.click(await screen.findByRole('button', { name: 'Editar Tomate' }));

  expect(screen.getByLabelText('Nombre')).toHaveValue('Tomate');
  expect(screen.getByLabelText('Tipo de merma')).toHaveValue('t1');
  expect(screen.queryByRole('option', { name: 'Por decidir' })).toBeNull();
  await user.clear(screen.getByLabelText('Nombre'));
  await user.type(screen.getByLabelText('Nombre'), 'Tomate fresco');
  await user.selectOptions(screen.getByLabelText('Tipo de merma'), '');
  await user.click(screen.getByRole('button', { name: 'Guardar' }));

  const patch = fetchMock.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(patch?.[1]?.body))).toEqual({
    operacion: 'guardar', catalogo: 'producto_merma', id: 'p1', revision: 4,
    valor: 'Tomate fresco', perteneceA: null,
  });
  expect(screen.getByRole('button', { name: 'Aprobar Tomate' })).toBeInTheDocument();
});

test('muestra el error del servidor sin perder el borrador ni duplicar el envío', async () => {
  let responder: (response: Response) => void = () => {};
  const pendiente = new Promise<Response>((resolve) => { responder = resolve; });
  const fetchMock = vi.fn(async (_url: string, options?: RequestInit) => (
    options?.method === 'PATCH' ? pendiente : Response.json({ entradas })
  ));
  vi.stubGlobal('fetch', fetchMock);
  const user = userEvent.setup();
  render(<CatalogosPanel />);

  const editar = await screen.findByRole('button', { name: 'Editar Molinos del Sur' });
  await user.click(editar);
  await user.dblClick(screen.getByRole('button', { name: 'Guardar' }));
  expect(fetchMock.mock.calls.filter(([, options]) => options?.method === 'PATCH')).toHaveLength(1);
  responder(Response.json({ message: 'El nombre ya existe en este catálogo.' }, { status: 409 }));

  expect(await screen.findByRole('alert')).toHaveTextContent('El nombre ya existe en este catálogo.');
  expect(screen.getByLabelText('Nombre')).toHaveValue('Molinos del Sur');
  await user.click(screen.getByRole('button', { name: 'Cancelar' }));
  expect(editar).toHaveFocus();
});

test('desactiva y reactiva un proveedor conservando su fila', async () => {
  const entrada = { ...entradas[0] };
  const fetchMock = vi.fn(async (_url: string, options?: RequestInit) => {
    if (options?.method === 'PATCH') {
      const { activo } = JSON.parse(String(options.body));
      entrada.estado = activo ? 'aprobado' : 'inactivo';
      entrada.revision++;
      return Response.json({ ok: true });
    }
    return Response.json({ entradas: [entrada] });
  });
  vi.stubGlobal('fetch', fetchMock);
  const user = userEvent.setup();
  render(<CatalogosPanel />);

  await user.click(await screen.findByRole('button', { name: 'Desactivar Molinos del Sur' }));
  expect(screen.queryByLabelText('Motivo')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Desactivar' }));
  expect(await screen.findByText(/Inactivo · admin/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Reactivar Molinos del Sur' }));
  await user.click(screen.getByRole('button', { name: 'Reactivar' }));
  expect(await screen.findByText(/Aprobado · admin/)).toBeInTheDocument();
  expect(fetchMock.mock.calls.flatMap(([, o]) => o?.method === 'PATCH' ? [JSON.parse(String(o.body))] : [])).toEqual([
    { operacion: 'disponibilidad', id: 'a1', revision: 1, activo: false },
    { operacion: 'disponibilidad', id: 'a1', revision: 2, activo: true },
  ]);
});

test('elimina una entrada del catálogo únicamente al confirmar', async () => {
  let eliminada = false;
  const fetchMock = vi.fn(async (_url: string, options?: RequestInit) => {
    if (options?.method === 'DELETE') {
      eliminada = true;
      return Response.json({ ok: true });
    }
    return Response.json({ entradas: eliminada ? [] : [entradas[0]] });
  });
  vi.stubGlobal('fetch', fetchMock);
  const user = userEvent.setup();
  render(<CatalogosPanel />);
  const eliminar = await screen.findByRole('button', { name: 'Eliminar Molinos del Sur' });
  await user.click(eliminar);
  expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveFocus();
  await user.click(screen.getByRole('button', { name: 'Cancelar' }));
  expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'DELETE')).toBe(false);
  await user.click(eliminar);
  await user.click(screen.getByRole('button', { name: 'Eliminar' }));
  expect(await screen.findByText('Entrada eliminada.')).toBeInTheDocument();
  expect(screen.queryByText('Molinos del Sur')).not.toBeInTheDocument();
  const envio = fetchMock.mock.calls.find(([, options]) => options?.method === 'DELETE');
  expect(JSON.parse(String(envio?.[1]?.body))).toEqual({ id: 'a1', revision: 1 });
});
