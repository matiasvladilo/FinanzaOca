import { render, screen, within } from '@testing-library/react';
import React from 'react';
import { expect, test } from 'vitest';
import ResumenSucursales from './ResumenSucursales';

const venta = (nombre: string, valor: number) => ({ nombre, valor, porcentaje: 100, color: '#000' });

function totalDeGastos() {
  // El pie de la tabla: la fila cuyo primer encabezado dice TOTAL.
  // El texto es "Total": las mayúsculas del pie son CSS, no contenido.
  const filas = screen.getAllByRole('row');
  const pie = filas.find((f) => within(f).queryByText(/^Total$/i));
  if (!pie) throw new Error('no hay fila TOTAL');
  return within(pie).getAllByRole('cell')[2].textContent;
}

test('suma las sucursales que gastaron aunque no tengan ventas en el período', () => {
  // La Reina gastó y todavía no tiene cierre de caja cargado: igual suma.
  render(
    <ResumenSucursales
      distribucion={[venta('Bilbao', 30000)]}
      gastosPorSucursal={{ Bilbao: { gastos: 1071300 }, 'La Reina': { gastos: 400000 } }}
      totalVentas={30000}
      loading={false}
    />,
  );
  expect(screen.getByText('La Reina')).toBeInTheDocument();
  expect(totalDeGastos()).toBe('$1.471.300');
});

test('deja la Distribuidora fuera del total para no contarla dos veces', () => {
  // Vende a costo a los locales: su gasto ya está en las Facturas de cada uno.
  render(
    <ResumenSucursales
      distribucion={[venta('Bilbao', 30000)]}
      gastosPorSucursal={{ Bilbao: { gastos: 1000000 }, Distribuidora: { gastos: 500000 } }}
      totalVentas={30000}
      loading={false}
    />,
  );
  expect(screen.getByText('Distribuidora')).toBeInTheDocument();
  expect(totalDeGastos()).toBe('$1.000.000');
});

test('suma todas las sucursales cuando ninguna tiene ventas todavía', () => {
  render(
    <ResumenSucursales
      distribucion={[]}
      gastosPorSucursal={{ Bilbao: { gastos: 123456 }, 'La Reina': { gastos: 77777 } }}
      totalVentas={0}
      loading={false}
    />,
  );
  expect(totalDeGastos()).toBe('$201.233');
});
