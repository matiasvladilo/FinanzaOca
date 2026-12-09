import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import type { InvoiceRecord } from '@/lib/gestion-locales/invoice-contract';
import FacturasWorkspace from './FacturasWorkspace';

const endpoint = '/api/gestion-locales/facturas';
const invoice: InvoiceRecord = {
  id: 'test-factura',
  sucursal: 'bilbao',
  fecha: '2026-11-26',
  fechaEmision: '2026-11-24',
  tipo: 'GASTO',
  proveedor: 'Proveedor ficticio',
  totalFactura: 15000,
  mes: 11,
  estado: 'registrada',
  solicitud: null,
  revision: 1,
  subtipo: 'Factura',
  numeroCheque: null,
  medioPago: null,
  informacionPago: null,
  numeroFactura: '0008',
  creadoPor: 'local-prueba',
  creadoEn: '2026-11-26T12:00:00Z',
};

afterEach(() => vi.unstubAllGlobals());

function mockedApi(
  onGet?: (url: string) => Promise<Response>,
  onPost?: (options: RequestInit) => Promise<Response>,
  onPatch?: (options: RequestInit) => Promise<Response>,
) {
  const fetchMock = vi.fn((url: string, options?: RequestInit) => {
    if (options?.method === 'POST') {
      return onPost?.(options) ?? Promise.resolve(Response.json({ factura: invoice }, { status: 201 }));
    }
    if (options?.method === 'PATCH') return onPatch?.(options) ?? Promise.resolve(Response.json({ ok: true }));
    // El catálogo lo consulta cada CatalogoSelect al montarse: se responde acá
    // para que no entre en los conteos ni en los dobles de cada prueba.
    if (String(url).includes('/catalogos')) return Promise.resolve(Response.json({ entradas: [] }));
    return onGet?.(url) ?? Promise.resolve(Response.json({ facturas: [] }));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function completeRequiredFields(user: ReturnType<typeof userEvent.setup>) {
  // Las fechas se calculan sobre el mes real: un vencimiento de otro mes frena
  // el primer envío y pide confirmación, así que una fecha fija convertiría a
  // cada prueba que guarda en una bomba de tiempo.
  // La fecha de ingreso llega precargada con hoy: hay que vaciarla antes de
  // escribir una distinta, o el valor queda inválido.
  await user.clear(screen.getByLabelText('Fecha de ingreso'));
  await user.type(screen.getByLabelText('Fecha de ingreso'), diaQuinceDesplazado(0));
  await user.type(screen.getByLabelText('Fecha de vencimiento'), diaQuinceDesplazado(0));
  await user.type(screen.getByLabelText('Proveedor o emisor'), 'Proveedor ficticio');
  await user.type(screen.getByLabelText('Total factura (CLP)'), '15000');
}

test('registra y actualiza el historial para la sucursal asignada', async () => {
  let saved = false;
  const fetchMock = mockedApi(
    async () => Response.json({ facturas: saved ? [invoice] : [] }),
    async () => {
      saved = true;
      return Response.json({ factura: invoice }, { status: 201 });
    },
  );
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);

  expect(screen.queryByRole('combobox', { name: 'Filtrar por sucursal' })).not.toBeInTheDocument();
  expect(screen.queryByRole('combobox', { name: 'Sucursal' })).not.toBeInTheDocument();
  expect(await screen.findByText('Aún no hay facturas registradas.')).toBeInTheDocument();
  await completeRequiredFields(user);
  await user.type(screen.getByLabelText('Número de factura'), '0008');
  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));

  expect(await screen.findByText('Factura guardada en Bilbao.')).toBeInTheDocument();
  const history = screen.getByRole('region', { name: 'Facturas recientes' });
  expect(await within(history).findAllByText('Proveedor ficticio')).not.toHaveLength(0);
  expect(screen.getByLabelText('Proveedor o emisor')).toHaveValue('');
  const posts = fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST');
  const body = JSON.parse(String(posts[0]?.[1]?.body));
  expect(posts).toHaveLength(1);
  expect(body).toMatchObject({ totalFactura: 15000, numeroFactura: '0008', requestId: expect.any(String) });
  expect(body).not.toHaveProperty('sucursal');
  expect(body).not.toHaveProperty('creadoPor');
  expect(fetchMock.mock.calls
    .filter(([url, options]) => options?.method !== 'POST' && !String(url).includes('/catalogos'))
    .map(([url]) => url)).toEqual([endpoint, endpoint]);
});

function lifecycleApi(onPatch?: (options: RequestInit) => Promise<Response>) {
  return mockedApi(async (url) => {
    if (url.includes('factura=')) return Response.json({ eventos: [{
      id: 'created-event', tipo: 'created', actor: 'local-prueba', creadoEn: invoice.creadoEn,
      motivo: null, anterior: null, actual: invoice, autorizacionPeriodo: false,
    }] });
    if (url.includes('periodos=')) return Response.json({ periodos: [] });
    return Response.json({ facturas: [invoice] });
  }, undefined, onPatch);
}

async function openInvoice(user: ReturnType<typeof userEvent.setup>) {
  const [details] = await screen.findAllByRole('button', { name: 'Ver factura de Proveedor ficticio' });
  await user.click(details);
  await screen.findByText('Factura registrada');
}

test('el local solicita anulación y la gestión conserva el motivo y la revisión', async () => {
  const fetchMock = lifecycleApi();
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);
  await openInvoice(user);
  expect(screen.queryByRole('button', { name: 'Anular factura' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Solicitar anulación' }));
  await user.type(screen.getByLabelText('Motivo'), 'Factura duplicada');
  await user.click(screen.getByRole('button', { name: 'Enviar solicitud' }));
  expect(await screen.findByText('Solicitud enviada.')).toBeInTheDocument();
  const call = fetchMock.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
    facturaId: invoice.id, sucursal: 'bilbao', revision: 1, accion: 'solicitar_anulacion', motivo: 'Factura duplicada',
  });
});

test('el administrador corrige datos y confirma explícitamente si el período está cerrado', async () => {
  const fetchMock = lifecycleApi(vi.fn()
    .mockResolvedValueOnce(Response.json({ code: 'period_closed', message: 'Período cerrado.' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ok: true })));
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'admin' }} />);
  await openInvoice(user);
  await user.click(screen.getByRole('button', { name: 'Corregir factura' }));
  const detail = screen.getByRole('region', { name: 'Detalle de factura' });
  const total = within(detail).getByLabelText('Total factura (CLP)');
  // El campo es de texto con filtro de dígitos, no type="number".
  expect(total).toHaveValue('15000');
  await user.clear(total);
  await user.type(total, '30000');
  await user.type(within(detail).getByLabelText('Motivo'), 'Importe cotejado');
  await user.click(within(detail).getByRole('button', { name: 'Guardar corrección' }));
  const override = await screen.findByRole('checkbox', { name: 'Autorizar ajuste en período cerrado' });
  await user.click(override);
  await user.click(within(detail).getByRole('button', { name: 'Guardar corrección' }));
  expect(await screen.findByText('Corrección guardada.')).toBeInTheDocument();
  const posts = fetchMock.mock.calls.filter(([, options]) => options?.method === 'PATCH')
    .map(([, options]) => JSON.parse(String(options?.body)));
  expect(posts).toHaveLength(2);
  expect(posts[0]).toMatchObject({ autorizarPeriodo: false, cambios: { totalFactura: 30000, numeroFactura: '0008' } });
  expect(posts[1]).toMatchObject({ autorizarPeriodo: true, cambios: { totalFactura: 30000 } });
});

test('el administrador cierra un mes con motivo desde Facturas', async () => {
  const fetchMock = lifecycleApi();
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'admin' }} />);
  await user.click(screen.getByRole('button', { name: 'Gestionar períodos' }));
  const panel = await screen.findByRole('region', { name: 'Períodos de Facturas' });
  await waitFor(() => expect(within(panel).getByLabelText('Motivo')).toBeEnabled());
  await user.type(within(panel).getByLabelText('Motivo'), 'Cuadre mensual');
  await user.click(within(panel).getByRole('button', { name: 'Cerrar período' }));
  const call = fetchMock.mock.calls.find(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
    periodo: expect.stringMatching(/^\d{4}-\d{2}-01$/), cerrado: true, motivo: 'Cuadre mensual',
  });
});

test('el filtro de solicitudes permite llegar a facturas de páginas anteriores', async () => {
  const fetchMock = mockedApi(async (url) => {
    const query = new URL(url, 'http://127.0.0.1').searchParams;
    if (!query.has('pendientes')) return Response.json({ facturas: [invoice] });
    if (query.get('pagina') === '2') {
      return Response.json({ facturas: [{ ...invoice, proveedor: 'Proveedor antiguo', solicitud: 'correccion' }] });
    }
    return Response.json({ facturas: [{ ...invoice, solicitud: 'anulacion' }], hayMas: true });
  });
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'admin' }} />);
  await user.click(screen.getByRole('checkbox', { name: 'Solo solicitudes pendientes' }));
  await user.click(await screen.findByRole('button', { name: 'Siguiente' }));
  expect((await screen.findAllByText('Proveedor antiguo')).length).toBeGreaterThan(0);
  expect(fetchMock.mock.calls.some(([url]) => url.includes('pendientes=1') && url.includes('pagina=2'))).toBe(true);
});

test('cambiar la emisión retira la autorización concedida para un mes distinto', async () => {
  const fetchMock = lifecycleApi(vi.fn()
    .mockResolvedValueOnce(Response.json({ code: 'period_closed', message: 'Período cerrado.' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ok: true })));
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'admin' }} />);
  await openInvoice(user);
  await user.click(screen.getByRole('button', { name: 'Corregir factura' }));
  const detail = screen.getByRole('region', { name: 'Detalle de factura' });
  await user.type(within(detail).getByLabelText('Motivo'), 'Revisar la emisión');
  await user.click(within(detail).getByRole('button', { name: 'Guardar corrección' }));
  await user.click(await screen.findByRole('checkbox', { name: 'Autorizar ajuste en período cerrado' }));
  fireEvent.change(within(detail).getByLabelText('Fecha de vencimiento'), { target: { value: '2026-12-24' } });
  expect(screen.queryByRole('checkbox', { name: 'Autorizar ajuste en período cerrado' })).not.toBeInTheDocument();
  await user.click(within(detail).getByRole('button', { name: 'Guardar corrección' }));
  expect(await screen.findByText('Corrección guardada.')).toBeInTheDocument();
  const posts = fetchMock.mock.calls.filter(([, options]) => options?.method === 'PATCH');
  expect(JSON.parse(String(posts[1]?.[1]?.body))).toMatchObject({
    autorizarPeriodo: false, cambios: { fechaEmision: '2026-12-24' },
  });
});

test('señala los campos obligatorios y no envía una factura incompleta', async () => {
  const fetchMock = mockedApi();
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'admin' }} />);

  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Revisa los campos indicados.');
  expect(screen.getByLabelText('Sucursal')).toHaveAccessibleDescription('Elige la sucursal de la factura.');
  expect(screen.getByLabelText('Fecha de vencimiento')).toHaveAttribute('aria-invalid', 'true');
  expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
});

test('pide el número solo al elegir Cheque y lo retira si cambia el medio', async () => {
  const fetchMock = mockedApi();
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);
  await completeRequiredFields(user);
  const medio = screen.getByRole('combobox', { name: 'Medio de pago' });
  expect(screen.queryByLabelText('Subtipo')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Número de cheque')).not.toBeInTheDocument();

  await user.selectOptions(medio, 'Cheque');
  const cheque = screen.getByLabelText('Número de cheque');
  expect(cheque).toBeRequired();
  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));
  expect(cheque).toHaveAccessibleDescription('Ingresa el número de cheque.');
  expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);

  await user.type(cheque, '00004');
  await user.selectOptions(medio, 'Transferencia');
  expect(screen.queryByLabelText('Número de cheque')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));
  expect(await screen.findByText('Factura guardada en Bilbao.')).toBeInTheDocument();
  const post = fetchMock.mock.calls.find(([, options]) => options?.method === 'POST');
  expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ medioPago: 'Transferencia' });
  expect(JSON.parse(String(post?.[1]?.body))).not.toHaveProperty('numeroCheque');
  expect(medio).toHaveValue('');
});

test('informa el duplicado y reutiliza el identificador hasta que se modifica el formulario', async () => {
  const responses = [503, 409, 201];
  const fetchMock = mockedApi(undefined, async () => {
    const status = responses.shift();
    if (status === 201) return Response.json({ factura: invoice }, { status });
    if (status === 409) return Response.json({ code: 'duplicate', message: 'Ya existe una factura con este folio.' }, { status });
    return Response.json({ message: 'El servicio no está disponible. Intenta nuevamente.' }, { status });
  });
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'admin' }} />);
  await completeRequiredFields(user);
  await user.selectOptions(screen.getByLabelText('Sucursal'), 'bilbao');
  await user.type(screen.getByLabelText('Número de factura'), '0007');

  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('El servicio no está disponible.');
  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Ya existe una factura con este folio.');
  expect(fetchMock.mock.calls
    .filter(([url, options]) => options?.method !== 'POST' && !String(url).includes('/catalogos'))).toHaveLength(2);
  expect(screen.getByLabelText('Número de factura')).toHaveValue('0007');
  await user.clear(screen.getByLabelText('Número de factura'));
  await user.type(screen.getByLabelText('Número de factura'), '0008');
  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));
  expect(await screen.findByText('Factura guardada en Bilbao.')).toBeInTheDocument();

  const payloads = fetchMock.mock.calls
    .filter(([, options]) => options?.method === 'POST')
    .map(([, options]) => JSON.parse(String(options?.body)));
  expect(payloads).toHaveLength(3);
  expect(payloads[0]).toMatchObject({ sucursal: 'bilbao', numeroFactura: '0007' });
  expect(payloads[1].requestId).toBe(payloads[0].requestId);
  expect(payloads[2].requestId).not.toBe(payloads[0].requestId);
});

test('no vuelve a mostrar otra sucursal si una consulta anterior termina después del filtro actual', async () => {
  let resolveAll: (response: Response) => void = () => {};
  const allBranches = new Promise<Response>((resolve) => { resolveAll = resolve; });
  const fetchMock = mockedApi(async (url) => url === endpoint
    ? allBranches
    : Response.json({ facturas: [{ ...invoice, sucursal: 'la-reina', proveedor: 'Proveedor La Reina' }] }));
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'admin' }} />);

  await user.selectOptions(screen.getByLabelText('Filtrar por sucursal'), 'la-reina');
  expect(await screen.findAllByText('Proveedor La Reina')).not.toHaveLength(0);
  expect(screen.getByLabelText('Sucursal')).toHaveValue('');
  await act(async () => { resolveAll(Response.json({ facturas: [invoice] })); });

  expect(screen.queryByText('Proveedor ficticio')).not.toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith(`${endpoint}?sucursal=la-reina`, expect.any(Object));
});

test('ofrece reintentar la carga del historial si falla la consulta', async () => {
  const fetchMock = mockedApi(vi.fn()
    .mockResolvedValueOnce(Response.json({ message: 'No se pudieron cargar las facturas.' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ facturas: [invoice] })));
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'admin' }} />);

  expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar las facturas.');
  await user.click(screen.getByRole('button', { name: 'Reintentar carga' }));

  await waitFor(() => expect(fetchMock.mock.calls
    .filter(([url]) => !String(url).includes('/catalogos'))).toHaveLength(2));
  expect(await screen.findAllByText('Proveedor ficticio')).not.toHaveLength(0);
});

test('la fecha de ingreso viene precargada con hoy', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
  try {
    mockedApi(async () => Response.json({ facturas: [] }));
    render(<FacturasWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);
    expect(screen.getByLabelText('Fecha de ingreso')).toHaveValue('2026-11-28');
  } finally {
    vi.useRealTimers();
  }
});

test('de noche la fecha precargada no se adelanta al día siguiente', () => {
  // A las 22:00 en Chile ya es el día siguiente en UTC: usar toISOString()
  // para armar el valor adelantaría la fecha un día.
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 10, 28, 22, 30, 0));
  try {
    mockedApi(async () => Response.json({ facturas: [] }));
    render(<FacturasWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);
    expect(screen.getByLabelText('Fecha de ingreso')).toHaveValue('2026-11-28');
  } finally {
    vi.useRealTimers();
  }
});

/** Día 15 del mes indicado respecto de hoy. Se calcula sobre la fecha real en
 *  vez de usar temporizadores falsos: userEvent se cuelga con ellos. */
function diaQuinceDesplazado(meses: number) {
  const now = new Date();
  const fecha = new Date(now.getFullYear(), now.getMonth() + meses, 15);
  return `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-15`;
}

async function completarConVencimiento(user: ReturnType<typeof userEvent.setup>, vencimiento: string) {
  await completeRequiredFields(user);
  await user.clear(screen.getByLabelText('Fecha de vencimiento'));
  await user.type(screen.getByLabelText('Fecha de vencimiento'), vencimiento);
}

function posts(fetchMock: ReturnType<typeof mockedApi>) {
  return fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST');
}

test('un vencimiento de otro mes pide confirmación antes de guardar', async () => {
  const fetchMock = mockedApi(async () => Response.json({ facturas: [] }));
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);

  await completarConVencimiento(user, diaQuinceDesplazado(-2));
  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));

  expect(await screen.findByRole('button', { name: 'Confirmar y guardar' })).toBeInTheDocument();
  expect(posts(fetchMock)).toHaveLength(0);

  await user.click(screen.getByRole('button', { name: 'Confirmar y guardar' }));
  expect(posts(fetchMock)).toHaveLength(1);
});

test('un vencimiento del mes en curso guarda al primer intento', async () => {
  const fetchMock = mockedApi(async () => Response.json({ facturas: [] }));
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);

  await completarConVencimiento(user, diaQuinceDesplazado(0));
  await user.click(screen.getByRole('button', { name: 'Guardar factura' }));

  expect(posts(fetchMock)).toHaveLength(1);
});

test('los filtros viajan en la consulta y vuelven a la primera página', async () => {
  const fetchMock = mockedApi(async () => Response.json({ facturas: [] }));
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);

  await user.type(screen.getByLabelText('N.º de factura'), 'A-12');
  await user.type(screen.getByLabelText('Monto exacto'), '450000');
  await user.selectOptions(screen.getByLabelText('Buscar por fecha de'), 'ingreso');
  await user.type(screen.getByLabelText('Desde'), '2026-10-01');
  await user.click(screen.getByRole('button', { name: 'Aplicar filtros' }));

  await waitFor(() => {
    const urls = fetchMock.mock.calls
      .filter(([, options]) => options?.method !== 'POST')
      .map(([url]) => String(url));
    const ultima = urls[urls.length - 1];
    expect(ultima).toContain('numero=A-12');
    expect(ultima).toContain('monto=450000');
    expect(ultima).toContain('campoFecha=ingreso');
    expect(ultima).toContain('desde=2026-10-01');
    expect(ultima).not.toContain('pagina=');
  });
});

test('el monto y el número de cheque descartan todo lo que no sea un dígito', async () => {
  mockedApi(async () => Response.json({ facturas: [] }));
  const user = userEvent.setup();
  render(<FacturasWorkspace scope={{ role: 'local', branch: 'bilbao' }} />);

  // 1e5 es notación científica válida para un input numérico: Number('1e5')
  // da 100000, así que se guardaría un monto que nadie escribió.
  await user.type(screen.getByLabelText('Total factura (CLP)'), '1e5x-2.3');
  expect(screen.getByLabelText('Total factura (CLP)')).toHaveValue('1523');

  await user.selectOptions(screen.getByLabelText('Medio de pago'), 'Cheque');
  await user.type(screen.getByLabelText('Número de cheque'), 'AB-00 12');
  expect(screen.getByLabelText('Número de cheque')).toHaveValue('0012');
});
