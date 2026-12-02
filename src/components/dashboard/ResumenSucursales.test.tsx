import { render, screen, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import ResumenSucursales from './ResumenSucursales';

const distribucion = [
  { nombre: 'La Reina',   valor: 1_000_000, porcentaje: 67, color: '#3B82F6' },
  { nombre: 'Producción', valor:   500_000, porcentaje: 33, color: '#10B981' },
];
const gastosPorSucursal = {
  'La Reina':   { gastos: 400_000 },
  'Producción': { gastos: 900_000 },
};

describe('ResumenSucursales', () => {
  test('sin gastosReferenciales suma todas las unidades con ventas al total', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
      />,
    );
    // 400.000 + 900.000
    expect(screen.getByText('$1.300.000')).toBeInTheDocument();
  });

  test('una unidad referencial muestra su gasto pero no entra en el total del pie', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
        gastosReferenciales={['Producción']}
      />,
    );
    expect(screen.getByText('$900.000')).toBeInTheDocument();  // se sigue mostrando
    // Buscar específicamente en el pie: total del pie = solo La Reina
    const pie = screen.getByText('Total').closest('tr')!;
    expect(within(pie).getByText('$400.000')).toBeInTheDocument();
    expect(screen.queryByText('$1.300.000')).not.toBeInTheDocument();
  });

  test('una unidad referencial no muestra Índice 60', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
        gastosReferenciales={['Producción']}
      />,
    );
    const filaProduccion = screen.getByText('Producción').closest('tr')!;
    // La Reina sí tiene índice (400.000 / 1.000.000 = 40,0%)
    expect(screen.getByText('40.0%')).toBeInTheDocument();
    // Producción no: 900.000 / 500.000 no significa nada
    expect(within(filaProduccion).queryByText(/%$/)).not.toBeInTheDocument();
  });

  test('marca el gasto referencial con la etiqueta "ref."', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
        gastosReferenciales={['Producción']}
      />,
    );
    const filaProduccion = screen.getByText('Producción').closest('tr')!;
    expect(within(filaProduccion).getByText('ref.')).toBeInTheDocument();
  });
});
