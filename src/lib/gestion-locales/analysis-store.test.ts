import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadAnalysisRows, loadCashAnalysisRows, type AnalysisInvoice, type AnalysisTransfer } from './analysis-store';
import { openRecordsRelay } from './records-staging';

vi.mock('server-only', () => ({}));
vi.mock('./records-staging', async (importOriginal) => ({
  ...await importOriginal<typeof import('./records-staging')>(),
  openRecordsRelay: vi.fn(),
}));

const readInvoices = vi.fn();
const readTransfers = vi.fn();
const readCash = vi.fn();

const invoice: AnalysisInvoice = {
  id: '00000000-0000-4000-8000-000000000001', branch: 'pv', fecha_emision: '2026-07-01',
  tipo: 'GASTO', proveedor: 'Proveedor', total_factura: 50_000, medio_pago: null, subtipo: 'Factura',
};

const transfer: AnalysisTransfer = {
  id: '00000000-0000-4000-8000-000000000003', origen: 'bilbao', destino: 'pv',
  fecha_imputacion: '2026-07-03', monto: 15_000, factura_id: '00000000-0000-4000-8000-000000000005',
};

beforeEach(() => {
  readInvoices.mockReset().mockResolvedValue([]);
  readTransfers.mockReset().mockResolvedValue([]);
  readCash.mockReset().mockResolvedValue([]);
  vi.mocked(openRecordsRelay).mockReset().mockImplementation(async (_session, resource) => ({
    call: vi.fn(), readRows: resource === '/facturas' ? readInvoices : resource === '/traspasos' ? readTransfers : readCash,
  }));
});

it('lee únicamente los campos financieros de los cierres para la sucursal desde su corte', async () => {
  await loadCashAnalysisRows('session', 'bilbao', '2026-09-03');
  expect(openRecordsRelay).toHaveBeenCalledWith('session', '/cierres');
  expect(Object.fromEntries(readCash.mock.calls[0][1])).toMatchObject({
    branch: 'eq.bilbao', fecha: 'gte.2026-09-03', estado: 'eq.registrada', order: 'id.asc',
    select: 'id,branch,fecha,efectivo,tarjetas,transferencias,total_ventas',
  });
});

describe('loadAnalysisRows', () => {
  it('reads registered invoices and confirmed transfers involving the selected branch from the cutoff', async () => {
    await loadAnalysisRows('session', 'pv', '2026-07-01');

    expect(openRecordsRelay).toHaveBeenCalledWith('session', '/facturas');
    expect(openRecordsRelay).toHaveBeenCalledWith('session', '/traspasos');
    expect(readInvoices).toHaveBeenCalledWith('', expect.any(URLSearchParams));
    expect(Object.fromEntries(readInvoices.mock.calls[0][1])).toMatchObject({
      branch: 'eq.pv', estado: 'eq.registrada', fecha_emision: 'gte.2026-07-01', order: 'id.asc',
      select: 'id,branch,fecha_emision,tipo,proveedor,total_factura,medio_pago,subtipo',
    });
    expect(readTransfers).toHaveBeenCalledWith('', expect.any(URLSearchParams));
    expect(Object.fromEntries(readTransfers.mock.calls[0][1])).toMatchObject({
      or: '(origen.eq.pv,destino.eq.pv)', estado: 'eq.confirmado', fecha_imputacion: 'gte.2026-07-01', order: 'id.asc',
      select: 'id,origen,destino,fecha_imputacion,monto,factura_id',
    });
  });

  it('leaves the branch unrestricted when no branch is selected', async () => {
    await loadAnalysisRows('session', null, '2026-07-01');

    expect(readInvoices.mock.calls[0][1].has('branch')).toBe(false);
    expect(readTransfers.mock.calls[0][1].has('or')).toBe(false);
  });

  it('collects both pages from each resource with no missing or repeated rows', async () => {
    const nextInvoice = { ...invoice, id: '00000000-0000-4000-8000-000000000002', fecha_emision: '2026-07-01' };
    const nextTransfer = { ...transfer, id: '00000000-0000-4000-8000-000000000004', factura_id: null };
    readInvoices.mockResolvedValueOnce([invoice]).mockResolvedValueOnce([nextInvoice]);
    readTransfers.mockResolvedValueOnce([transfer]).mockResolvedValueOnce([nextTransfer]);

    await expect(loadAnalysisRows('session', 'pv', '2026-07-01')).resolves.toEqual({
      invoices: [invoice, nextInvoice], transfers: [transfer, nextTransfer],
    });

    expect(readInvoices.mock.calls.map(([, query]) => query.get('id'))).toEqual([
      null, `gt.${invoice.id}`, `gt.${nextInvoice.id}`,
    ]);
    expect(readTransfers.mock.calls.map(([, query]) => query.get('id'))).toEqual([
      null, `gt.${transfer.id}`, `gt.${nextTransfer.id}`,
    ]);
    expect(readInvoices.mock.calls[1][1].get('branch')).toBe('eq.pv');
    expect(readTransfers.mock.calls[1][1].get('or')).toBe('(origen.eq.pv,destino.eq.pv)');
  });

  it('propagates a relay failure in a later page instead of returning partial rows', async () => {
    const relayFailure = new Error('relay failure');
    readInvoices.mockResolvedValueOnce([invoice]).mockRejectedValueOnce(relayFailure);

    await expect(loadAnalysisRows('session', 'pv', '2026-07-01')).rejects.toBe(relayFailure);
  });

  it('rejects if the relay repeats a page', async () => {
    readInvoices.mockResolvedValue([invoice]);

    await expect(loadAnalysisRows('session', 'pv', '2026-07-01')).rejects.toMatchObject({ code: 'upstream' });
    expect(readInvoices).toHaveBeenCalledTimes(2);
  });
});
