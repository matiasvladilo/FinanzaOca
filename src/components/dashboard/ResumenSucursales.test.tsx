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
    // Producción no: 900.000 / 500.000 no significa nada. Se acota a la celda
    // del Índice 60 a propósito — sobre toda la fila el assert también
    // mediría la celda de "% Total", que SÍ tiene que mostrar su porcentaje
    // (ver el test de abajo).
    const celdaIndice = filaProduccion.querySelectorAll('td')[3];
    expect(within(celdaIndice as HTMLElement).queryByText(/%$/)).not.toBeInTheDocument();
    expect(celdaIndice.textContent).toBe('—');
  });

  test('una unidad referencial sí muestra su % de participación en las ventas', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
        gastosReferenciales={['Producción']}
      />,
    );
    // Su venta externa entra en el total del pie, así que su participación
    // tiene significado y la columna tiene que seguir sumando 100%.
    const filaProduccion = screen.getByText('Producción').closest('tr')!;
    const celdaPorcentaje = filaProduccion.querySelectorAll('td')[4];
    expect(within(celdaPorcentaje as HTMLElement).getByText('33%')).toBeInTheDocument();
  });

  test('una unidad referencial sin ventas en el período se muestra como referencial, no como "solo gastos"', () => {
    // Mes sin pan externo: Producción no aparece en `distribucion` (no tiene
    // venta que mostrar) pero su gasto sigue siendo referencial.
    render(
      <ResumenSucursales
        distribucion={[{ nombre: 'La Reina', valor: 1_000_000, porcentaje: 100, color: '#3B82F6' }]}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_000_000}
        loading={false}
        gastosReferenciales={['Producción']}
      />,
    );
    const filaProduccion = screen.getByText('Producción').closest('tr')!;
    expect(within(filaProduccion).getByText('ref.')).toBeInTheDocument();
    expect(within(filaProduccion).queryByText('solo gastos')).not.toBeInTheDocument();
    // Y su gasto sigue sin sumar al pie: total = solo La Reina.
    const pie = screen.getByText('Total').closest('tr')!;
    expect(within(pie).getByText('$400.000')).toBeInTheDocument();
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
