import { render, screen, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import ResumenSucursales from './ResumenSucursales';

// Escenario base, con los dos tipos de unidad que conviven en la tabla:
//   - La Reina: sucursal normal, todo su gasto es real y suma.
//   - Producción: vende $500k afuera y le vende a las sucursales. De sus
//     $900k de insumos, $100k produjeron la venta externa (suman) y $800k
//     produjeron lo que compraron las sucursales (referencial, ya lo tienen
//     ellas en sus Facturas).
const distribucion = [
  { nombre: 'La Reina',   valor: 1_000_000, porcentaje: 67, color: '#3B82F6' },
  { nombre: 'Producción', valor:   500_000, porcentaje: 33, color: '#10B981' },
];
const gastosPorSucursal = {
  'La Reina':   { gastos: 400_000 },
  'Producción': { gastos: 100_000, referencial: 800_000 },
};

describe('ResumenSucursales', () => {
  test('el total del pie suma solo la parte real del gasto de cada fila', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
      />,
    );
    const pie = screen.getByText('Total').closest('tr')!;
    // 400.000 + 100.000, NO los 800.000 referenciales de Producción
    expect(within(pie).getByText('$500.000')).toBeInTheDocument();
    expect(screen.queryByText('$1.300.000')).not.toBeInTheDocument();
  });

  test('la fila muestra la parte que suma y la referencial por separado', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
      />,
    );
    const fila = screen.getByText('Producción').closest('tr')!;
    expect(within(fila).getByText('$100.000')).toBeInTheDocument();
    expect(within(fila).getByText(/\$800k/)).toBeInTheDocument();
    expect(within(fila).getByText('ref.')).toBeInTheDocument();
  });

  test('el Índice 60 de una unidad con gasto partido usa solo la parte real', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
      />,
    );
    const fila = screen.getByText('Producción').closest('tr')!;
    const celdaIndice = fila.querySelectorAll('td')[3] as HTMLElement;
    // 100.000 / 500.000 = 20%, no 900.000 / 500.000 = 180%
    expect(within(celdaIndice).getByText('20.0%')).toBeInTheDocument();
  });

  test('una unidad sin parte real no muestra Índice 60', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={{ ...gastosPorSucursal, 'Producción': { gastos: 0, referencial: 900_000 } }}
        totalVentas={1_500_000}
        loading={false}
      />,
    );
    const fila = screen.getByText('Producción').closest('tr')!;
    const celdaIndice = fila.querySelectorAll('td')[3] as HTMLElement;
    expect(celdaIndice.textContent).toBe('—');
  });

  test('una unidad con gasto partido sí muestra su % de participación', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
      />,
    );
    // Su venta externa entra en el total del pie, así que su participación
    // tiene significado y la columna tiene que seguir sumando 100%.
    const fila = screen.getByText('Producción').closest('tr')!;
    const celdaPorcentaje = fila.querySelectorAll('td')[4] as HTMLElement;
    expect(within(celdaPorcentaje).getByText('33%')).toBeInTheDocument();
  });

  test('una sucursal normal no muestra ninguna etiqueta referencial', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
      />,
    );
    const fila = screen.getByText('La Reina').closest('tr')!;
    expect(within(fila).getByText('$400.000')).toBeInTheDocument();
    expect(within(fila).queryByText('ref.')).not.toBeInTheDocument();
  });
});

describe('ResumenSucursales — unidades sin venta propia', () => {
  const base = {
    distribucion: [{ nombre: 'La Reina', valor: 1_000_000, porcentaje: 100, color: '#3B82F6' }],
    totalVentas: 1_000_000,
    loading: false,
  };
  // Distribuidora traspasa a costo: su gasto va entero en `referencial`.
  const conDistribuidora = {
    'La Reina': { gastos: 400_000 },
    Distribuidora: { gastos: 0, referencial: 700_000 },
  };

  test('Distribuidora aparece en gris con "ref." y fuera del total', () => {
    render(<ResumenSucursales {...base} gastosPorSucursal={conDistribuidora} />);
    const fila = screen.getByText('Distribuidora').closest('tr')!;
    expect(within(fila).getByText('$700.000')).toBeInTheDocument();
    expect(within(fila).getAllByText('ref.').length).toBeGreaterThan(0);
    const celdaGasto = fila.querySelectorAll('td')[2] as HTMLElement;
    expect(celdaGasto.className + (celdaGasto.innerHTML ?? '')).toMatch(/text-gray-400/);

    const pie = screen.getByText('Total').closest('tr')!;
    expect(within(pie).getByText('$400.000')).toBeInTheDocument();
  });

  test('Producción en un mes sin pan externo cae acá y sigue sin sumar', () => {
    render(
      <ResumenSucursales
        {...base}
        gastosPorSucursal={{ 'La Reina': { gastos: 400_000 }, 'Producción': { gastos: 0, referencial: 900_000 } }}
      />,
    );
    const fila = screen.getByText('Producción').closest('tr')!;
    expect(within(fila).getByText('$900.000')).toBeInTheDocument();
    const pie = screen.getByText('Total').closest('tr')!;
    expect(within(pie).getByText('$400.000')).toBeInTheDocument();
  });

  test('muestra la venta interna como referencial sin sumarla al total', () => {
    render(
      <ResumenSucursales
        {...base}
        gastosPorSucursal={conDistribuidora}
        ventasReferenciales={{ Distribuidora: 2_500_000 }}
      />,
    );
    const fila = screen.getByText('Distribuidora').closest('tr')!;
    const celdaVentas = fila.querySelectorAll('td')[1] as HTMLElement;
    expect(within(celdaVentas).getByText('$2.500.000')).toBeInTheDocument();
    expect(celdaVentas.className).toMatch(/text-gray-400/);

    const pie = screen.getByText('Total').closest('tr')!;
    expect(within(pie).getByText('$1.000.000')).toBeInTheDocument();
    expect(within(pie).queryByText('$3.500.000')).not.toBeInTheDocument();
  });

  test('sin venta referencial la celda de ventas queda en guión', () => {
    render(<ResumenSucursales {...base} gastosPorSucursal={conDistribuidora} />);
    const fila = screen.getByText('Distribuidora').closest('tr')!;
    const celdaVentas = fila.querySelectorAll('td')[1] as HTMLElement;
    expect(celdaVentas.textContent).toBe('—');
  });
});
