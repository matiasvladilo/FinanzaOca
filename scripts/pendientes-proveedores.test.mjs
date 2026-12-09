import assert from 'node:assert/strict';
import test from 'node:test';
import { pendientesProveedores } from './pendientes-proveedores.mjs';

const hoy = '2026-12-09';

test('separa lo ya cargado, lo fusionado y lo que falta decidir', () => {
  const result = pendientesProveedores(
    [
      { proveedor: 'Chiper', origen: 'Bilbao', fila: 2, monto: 1000, vencimiento: '2026-12-01' },
      { proveedor: 'SABROSITAS', origen: 'PV', fila: 3, monto: 2000, vencimiento: '2026-11-01' },
      { proveedor: 'Molinos Sur', origen: 'PT', fila: 4, monto: 9000, vencimiento: '2026-12-02' },
    ],
    [
      { valor: 'Chiper', estado: 'aprobado', destino: null },
      { valor: 'Sabrocitas', estado: 'aprobado', destino: null },
      { valor: 'SABROSITAS', estado: 'descartado', destino: 'Sabrocitas' },
    ],
    { hoy },
  );
  assert.deepEqual(result.cargados.map((e) => e.nombre), ['Chiper']);
  assert.deepEqual(result.fusionados.map((e) => [e.nombre, e.destino]), [['SABROSITAS', 'Sabrocitas']]);
  assert.deepEqual(result.porDecidir.map((e) => e.nombre), ['Molinos Sur']);
  assert.equal(result.totales.nombres, 3);
  assert.equal(result.totales.montoPorDecidir, 9000);
});

test('agrupa mayúsculas y espacios antes de comparar contra el catálogo', () => {
  const result = pendientesProveedores(
    [
      { proveedor: 'JUMBO', monto: 100, vencimiento: '2026-12-01' },
      { proveedor: '  jumbo  ', monto: 200, vencimiento: '2026-12-02' },
    ],
    [{ valor: 'jumbo', estado: 'aprobado', destino: null }],
    { hoy },
  );
  assert.equal(result.totales.nombres, 1);
  assert.equal(result.porDecidir.length, 0);
  assert.deepEqual(result.cargados[0].variantes, ['jumbo', 'JUMBO']);
});

test('ordena por monto y marca la vigencia según el último vencimiento', () => {
  const result = pendientesProveedores(
    [
      { proveedor: 'Reciente', monto: 500, vencimiento: '2026-11-20' },
      { proveedor: 'Antiguo', monto: 8000, vencimiento: '2025-12-01' },
    ],
    [],
    { hoy, umbralMeses: 3 },
  );
  assert.deepEqual(result.porDecidir.map((e) => e.nombre), ['Antiguo', 'Reciente']);
  const [antiguo, reciente] = result.porDecidir;
  assert.equal(antiguo.sugerencia, 'revisar vigencia');
  assert.equal(antiguo.mesesSinFacturar, 12);
  assert.equal(reciente.sugerencia, 'vigente');
  assert.equal(reciente.mesesSinFacturar, 0);
});

test('propone el destino aprobado cuando el nombre normalizado coincide', () => {
  const result = pendientesProveedores(
    [{ proveedor: 'KBRON SpA', monto: 100, vencimiento: '2026-12-01' }],
    [{ valor: 'Kbron', estado: 'aprobado', destino: null }],
    { hoy },
  );
  assert.equal(result.porDecidir.length, 1);
  assert.equal(result.porDecidir[0].equivalenteAprobado, 'Kbron');
  assert.equal(result.porDecidir[0].sugerencia, 'fusionar');
});

test('avisa de entradas aprobadas que deberían revisarse juntas', () => {
  const result = pendientesProveedores(
    [{ proveedor: 'PALTA', monto: 100, vencimiento: '2026-12-01' }],
    [
      { valor: 'PALTA', estado: 'aprobado', destino: null },
      { valor: 'PALTAS', estado: 'aprobado', destino: null },
      { valor: 'Palta SpA', estado: 'aprobado', destino: null },
      { valor: 'Pan Externo', estado: 'aprobado', destino: null },
    ],
    { hoy },
  );
  assert.deepEqual(result.aprobadosParecidos, [
    { a: 'PALTA', b: 'Palta SpA', evidencia: 'nombre normalizado' },
    { a: 'PALTA', b: 'PALTAS', evidencia: 'singular y plural' },
    { a: 'PALTAS', b: 'Palta SpA', evidencia: 'singular y plural' },
  ]);
  assert(!result.aprobadosParecidos.some(p => [p.a, p.b].includes('Pan Externo')));
});

test('rechaza un catálogo con dos entradas de la misma clave', () => {
  assert.throws(
    () =>
      pendientesProveedores(
        [],
        [
          { valor: 'Chiper', estado: 'aprobado', destino: null },
          { valor: ' chiper ', estado: 'aprobado', destino: null },
        ],
        { hoy },
      ),
    /repetida/u,
  );
});

test('lista las entradas aprobadas que el inventario no respalda', () => {
  const result = pendientesProveedores(
    [{ proveedor: 'Chiper', monto: 100, vencimiento: '2026-12-01' }],
    [
      { valor: 'Chiper', estado: 'aprobado', destino: null },
      { valor: 'QA Catálogo', estado: 'aprobado', destino: null },
      { valor: 'Variante QA', estado: 'descartado', destino: 'QA Catálogo' },
    ],
    { hoy },
  );
  assert.deepEqual(result.sinInventario, ['QA Catálogo']);
});

test('mide la cobertura del catálogo en filas y monto', () => {
  const result = pendientesProveedores(
    [
      { proveedor: 'Chiper', monto: 300, vencimiento: '2026-12-01' },
      { proveedor: 'Chiper', monto: 300, vencimiento: '2026-12-02' },
      { proveedor: 'Molinos Sur', monto: 400, vencimiento: '2026-12-03' },
      { proveedor: '', monto: 0, vencimiento: null },
    ],
    [{ valor: 'Chiper', estado: 'aprobado', destino: null }],
    { hoy },
  );
  assert.deepEqual(result.cobertura, { filas: 2, filasTotales: 3, monto: 600, montoTotal: 1000 });
  assert.equal(result.totales.sinProveedor, 1);
});

test('rechaza un catálogo con una fusión hacia una entrada inexistente', () => {
  assert.throws(
    () => pendientesProveedores([], [{ valor: 'Variante', estado: 'descartado', destino: 'Ausente' }], { hoy }),
    /destino/u,
  );
});

test('rechaza montos que no son números finitos', () => {
  assert.throws(() => pendientesProveedores([{ proveedor: 'X', monto: 'mil' }], [], { hoy }), /monto/u);
});

test('no reporta antigüedad negativa con vencimientos futuros', () => {
  const result = pendientesProveedores(
    [{ proveedor: 'Adelantado', monto: 100, vencimiento: '2027-01-05' }],
    [],
    { hoy },
  );
  assert.equal(result.porDecidir[0].mesesSinFacturar, 0);
  assert.equal(result.porDecidir[0].sugerencia, 'vigente');
});

test('propone equivalencias por palabras compartidas, dentro y contra el catálogo', () => {
  const result = pendientesProveedores(
    [
      { proveedor: 'EUROPASTRY P.V', monto: 5000, vencimiento: '2026-12-01' },
      { proveedor: 'EUROPASTRY', monto: 4000, vencimiento: '2026-12-01' },
      { proveedor: 'soprole quesos', monto: 3000, vencimiento: '2026-12-01' },
      { proveedor: 'Molinos Sur', monto: 10, vencimiento: '2026-12-01' },
    ],
    [{ valor: 'SOPROLE', estado: 'aprobado', destino: null }],
    { hoy },
  );
  assert.deepEqual(result.equivalenciasPosibles, [
    { a: 'EUROPASTRY P.V', estadoA: 'por decidir', b: 'EUROPASTRY', estadoB: 'por decidir',
      evidencia: 'mismas palabras en otro orden', monto: 9000 },
    { a: 'soprole quesos', estadoA: 'por decidir', b: 'SOPROLE', estadoB: 'aprobado',
      evidencia: 'una contiene a la otra', monto: 3000 },
  ]);
  assert(!result.equivalenciasPosibles.some(p => [p.a, p.b].includes('Molinos Sur')));
});

test('no propone equivalencias entre dos entradas ya aprobadas', () => {
  const result = pendientesProveedores(
    [{ proveedor: 'Molinos Sur', monto: 10, vencimiento: '2026-12-01' }],
    [
      { valor: 'Savory', estado: 'aprobado', destino: null },
      { valor: 'Savory Helados', estado: 'aprobado', destino: null },
    ],
    { hoy },
  );
  assert.deepEqual(result.equivalenciasPosibles, []);
});
