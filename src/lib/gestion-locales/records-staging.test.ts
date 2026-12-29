// @vitest-environment node
import { expect, test, vi } from 'vitest';
import { openRecordsRelay, RecordsStoreError } from './records-staging';

vi.mock('server-only', () => ({}));

test('el propósito de lectura de gastos fijos no abre otros recursos', async () => {
  const abrir = openRecordsRelay(undefined, '/facturas', 'gasto-fijo-lectura');
  await expect(abrir).rejects.toBeInstanceOf(RecordsStoreError);
  await expect(abrir).rejects.toMatchObject({ code: 'forbidden' });
});
