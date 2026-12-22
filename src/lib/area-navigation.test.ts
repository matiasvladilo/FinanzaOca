import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { canChooseArea, localesEntranARegistros } from './area-navigation';
import { getRecordsActor, getRecordsAreaActor } from './gestion-locales/authorization';

const admin = { username: 'matias', role: 'admin' as const };
const local = { username: 'bilbao', role: 'local' as const, sucursal: 'Bilbao' };

/**
 * El candado temporal de Gestión de Locales. La suite corre con el candado
 * abierto (ver src/test/setup.ts), así que acá se apaga a mano para describir
 * lo que ve una sucursal mientras el área no esté conectada a producción.
 */
describe('candado de Gestión de Locales cerrado', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_GESTION_LOCALES_ABIERTO', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test('cerrado es el estado por defecto: sin la variable, nadie la destraba por accidente', () => {
    vi.stubEnv('NEXT_PUBLIC_GESTION_LOCALES_ABIERTO', undefined);
    expect(localesEntranARegistros()).toBe(false);
  });

  test('un valor que no sea exactamente "1" no abre el área', () => {
    vi.stubEnv('NEXT_PUBLIC_GESTION_LOCALES_ABIERTO', 'true');
    expect(localesEntranARegistros()).toBe(false);
  });

  test('el admin entra igual', () => {
    expect(canChooseArea(admin)).toBe(true);
    expect(getRecordsAreaActor(admin)).toMatchObject({ role: 'admin' });
  });

  test('la sucursal no puede elegir área aunque tenga su local cargado', () => {
    expect(canChooseArea(local)).toBe(false);
  });

  test('las APIs del área rechazan a la sucursal, no solo la navegación', () => {
    expect(getRecordsAreaActor(local)).toBeNull();
  });

  test('el análisis sigue intacto: getRecordsActor le resuelve su sucursal', () => {
    // Es el permiso con el que la sucursal ya usaba /ventas y la merma. El
    // candado es del área de registros, no de lo que venía funcionando.
    expect(getRecordsActor(local)).toMatchObject({ role: 'local', branch: 'bilbao' });
  });
});

describe('candado abierto', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_GESTION_LOCALES_ABIERTO', '1');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test('la sucursal recupera el área sin tocar código', () => {
    expect(localesEntranARegistros()).toBe(true);
    expect(canChooseArea(local)).toBe(true);
    expect(getRecordsAreaActor(local)).toMatchObject({ role: 'local', branch: 'bilbao' });
  });

  test('una sucursal sin local cargado sigue afuera', () => {
    expect(canChooseArea({ role: 'local', sucursal: '  ' })).toBe(false);
  });
});
