import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

describe('ResumenSucursales — toggle de compras internas', () => {
  const intercompania = { 'La Reina': 300_000 };

  test('sin gastosIntercompania no aparece el botón y nada se descuenta', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
        gastosReferenciales={['Producción']}
      />,
    );
    expect(screen.queryByRole('button', { name: /compras internas|gasto completo/i })).not.toBeInTheDocument();
    const filaLaReina = screen.getByText('La Reina').closest('tr')!;
    expect(within(filaLaReina).getByText('$400.000')).toBeInTheDocument();
  });

  test('por defecto descuenta la compra interna del gasto y del Índice 60', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
        gastosReferenciales={['Producción']}
        gastosIntercompania={intercompania}
      />,
    );
    const filaLaReina = screen.getByText('La Reina').closest('tr')!;
    // 400.000 - 300.000 de pan comprado a Producción
    expect(within(filaLaReina).getByText('$100.000')).toBeInTheDocument();
    expect(within(filaLaReina).getByText('neto')).toBeInTheDocument();
    // Índice 60: 100.000 / 1.000.000, no 400.000 / 1.000.000
    expect(within(filaLaReina).getByText('10.0%')).toBeInTheDocument();
    // El pie también baja
    const pie = screen.getByText('Total').closest('tr')!;
    expect(within(pie).getByText('$100.000')).toBeInTheDocument();
  });

  test('el botón vuelve a la vista con el gasto de mercadería completo', async () => {
    const user = userEvent.setup();
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={gastosPorSucursal}
        totalVentas={1_500_000}
        loading={false}
        gastosReferenciales={['Producción']}
        gastosIntercompania={intercompania}
      />,
    );
    await user.click(screen.getByRole('button', { name: /sin compras internas/i }));

    const filaLaReina = screen.getByText('La Reina').closest('tr')!;
    expect(within(filaLaReina).getByText('$400.000')).toBeInTheDocument();
    expect(within(filaLaReina).queryByText('neto')).not.toBeInTheDocument();
    expect(within(filaLaReina).getByText('40.0%')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /gasto completo/i })).toBeInTheDocument();
  });

  test('el descuento no toca a Distribuidora ni a las unidades referenciales', () => {
    render(
      <ResumenSucursales
        distribucion={distribucion}
        gastosPorSucursal={{ ...gastosPorSucursal, Distribuidora: { gastos: 700_000 } }}
        totalVentas={1_500_000}
        loading={false}
        gastosReferenciales={['Producción']}
        gastosIntercompania={intercompania}
      />,
    );
    const filaDistri = screen.getByText('Distribuidora').closest('tr')!;
    expect(within(filaDistri).getByText('$700.000')).toBeInTheDocument();
    const filaProduccion = screen.getByText('Producción').closest('tr')!;
    expect(within(filaProduccion).getByText('$900.000')).toBeInTheDocument();
  });
});

describe('ResumenSucursales — filas sin venta propia', () => {
  test('Distribuidora se muestra en gris con "ref.", igual que Producción', () => {
    render(
      <ResumenSucursales
        distribucion={[{ nombre: 'La Reina', valor: 1_000_000, porcentaje: 100, color: '#3B82F6' }]}
        gastosPorSucursal={{ 'La Reina': { gastos: 400_000 }, Distribuidora: { gastos: 700_000 } }}
        totalVentas={1_000_000}
        loading={false}
        gastosReferenciales={['Producción']}
      />,
    );
    const filaDistri = screen.getByText('Distribuidora').closest('tr')!;
    expect(within(filaDistri).getByText('ref.')).toBeInTheDocument();
    expect(within(filaDistri).queryByText('solo gastos')).not.toBeInTheDocument();
    // En gris, no en rojo: su gasto no suma al grupo
    const celdaGasto = filaDistri.querySelectorAll('td')[2] as HTMLElement;
    expect(celdaGasto.className).toMatch(/text-gray-400/);
    // Y sigue fuera del total del pie
    const pie = screen.getByText('Total').closest('tr')!;
    expect(within(pie).getByText('$400.000')).toBeInTheDocument();
  });
});

describe('ResumenSucursales — venta referencial', () => {
  const base = {
    distribucion: [{ nombre: 'La Reina', valor: 1_000_000, porcentaje: 100, color: '#3B82F6' }],
    gastosPorSucursal: { 'La Reina': { gastos: 400_000 }, Distribuidora: { gastos: 700_000 } },
    totalVentas: 1_000_000,
    loading: false,
  };

  test('Distribuidora muestra su venta interna en gris con "ref."', () => {
    render(<ResumenSucursales {...base} ventasReferenciales={{ Distribuidora: 2_500_000 }} />);
    const fila = screen.getByText('Distribuidora').closest('tr')!;
    const celdaVentas = fila.querySelectorAll('td')[1] as HTMLElement;
    expect(within(celdaVentas).getByText('$2.500.000')).toBeInTheDocument();
    expect(celdaVentas.className).toMatch(/text-gray-400/);
  });

  test('la venta referencial no suma al total de ventas del pie', () => {
    render(<ResumenSucursales {...base} ventasReferenciales={{ Distribuidora: 2_500_000 }} />);
    const pie = screen.getByText('Total').closest('tr')!;
    // El total es el que recibe por prop (solo venta real), no 1.000.000 + 2.500.000
    expect(within(pie).getByText('$1.000.000')).toBeInTheDocument();
    expect(within(pie).queryByText('$3.500.000')).not.toBeInTheDocument();
  });

  test('sin venta referencial la celda sigue mostrando un guión', () => {
    render(<ResumenSucursales {...base} />);
    const fila = screen.getByText('Distribuidora').closest('tr')!;
    const celdaVentas = fila.querySelectorAll('td')[1] as HTMLElement;
    expect(celdaVentas.textContent).toBe('—');
  });
});
