import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';

import MonthMultiSelect from './MonthMultiSelect';

// El escenario real que motivó el rediseño: 2025 llegó incompleto (la planilla
// arrancó en marzo y tiene huecos), 2026 está completo y 2027 recién tiene
// enero, cargado por vencimiento.
const MESES = [
  '2025-03', '2025-04', '2025-06', '2025-07', '2025-11', '2025-12',
  ...Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`),
  '2027-01',
];

/** Envoltorio con estado, para poder testear la selección como la vive el usuario. */
function Host({ inicial = new Set<string>(), meses = MESES }: { inicial?: Set<string>; meses?: string[] }) {
  const [sel, setSel] = useState(inicial);
  return <MonthMultiSelect mesesDisponibles={meses} selected={sel} onChange={setSel} />;
}

async function abrirPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /Período/ }));
}

/** Los botones de mes de la grilla, sin agarrar las pestañas ni el pie.
 *  Se distinguen por aria-pressed, que sólo llevan las celdas de mes. */
function celdasDeMes(): HTMLElement[] {
  return screen.getAllByRole('button').filter(b => b.hasAttribute('aria-pressed'));
}

describe('MonthMultiSelect — pestañas de año', () => {
  // scrollIntoView no existe en jsdom.
  Element.prototype.scrollIntoView = vi.fn();

  test('dibuja una pestaña por año, de más viejo a más nuevo', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await abrirPanel(user);

    const tabs = screen.getAllByRole('tab');
    expect(tabs.map(t => t.textContent)).toEqual(['2025', '2026', '2027']);
  });

  test('la grilla siempre tiene 12 celdas, tenga el año los datos que tenga', async () => {
    const user = userEvent.setup();
    render(<Host inicial={new Set(['2025-03'])} />);
    await abrirPanel(user);

    expect(celdasDeMes()).toHaveLength(12);
  });

  test('abre en el año del mes ya elegido', async () => {
    const user = userEvent.setup();
    render(<Host inicial={new Set(['2027-01'])} />);
    await abrirPanel(user);

    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('2027');
  });

  test('en un año incompleto, los meses sin datos quedan deshabilitados', async () => {
    const user = userEvent.setup();
    render(<Host inicial={new Set(['2025-03'])} />);
    await abrirPanel(user);

    const celdas = celdasDeMes();
    // 2025 tiene datos en Mar, Abr, Jun, Jul, Nov y Dic: 6 habilitados, 6 no.
    expect(celdas.filter(c => !c.hasAttribute('disabled'))).toHaveLength(6);
    expect(celdas[0]).toBeDisabled();                    // Ene
    expect(celdas[2]).toBeEnabled();                     // Mar
    expect(celdas[0]).toHaveAttribute('title', 'Sin facturas cargadas en este mes');
  });

  test('cambiar de pestaña NO borra lo elegido en otro año, y el pie lo avisa', async () => {
    const user = userEvent.setup();
    render(<Host inicial={new Set(['2026-12'])} />);
    await abrirPanel(user);

    await user.click(screen.getByRole('tab', { name: '2027' }));

    // La selección sobrevive: el trigger la sigue mostrando.
    expect(screen.getByRole('button', { name: /Dic 2026/ })).toBeInTheDocument();
    expect(screen.getByText('1 mes elegido en 2026 ›')).toBeInTheDocument();
  });

  test('el aviso del pie lleva de vuelta al año donde está la selección', async () => {
    const user = userEvent.setup();
    render(<Host inicial={new Set(['2026-12'])} />);
    await abrirPanel(user);
    await user.click(screen.getByRole('tab', { name: '2027' }));

    await user.click(screen.getByText('1 mes elegido en 2026 ›'));

    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('2026');
  });

  test('"Todo el año" selecciona sólo los meses con datos del año visible', async () => {
    const user = userEvent.setup();
    render(<Host inicial={new Set(['2025-03'])} />);
    await abrirPanel(user);

    await user.click(screen.getByRole('button', { name: 'Todo el año' }));

    // 2025 sólo tiene 6 meses con datos — no se seleccionan los 12.
    expect(screen.getByRole('button', { name: /6 meses/ })).toBeInTheDocument();
    // Y no tocó los otros años: el pie no avisa nada.
    expect(screen.queryByText(/elegido|elegidos/)).not.toBeInTheDocument();
  });

  test('"Limpiar" arranca deshabilitado sin selección y borra todo cuando hay', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await abrirPanel(user);
    expect(screen.getByRole('button', { name: 'Limpiar' })).toBeDisabled();

    await user.click(within(screen.getByRole('tablist')).getByText('2026'));
    await user.click(screen.getAllByRole('button', { pressed: false })[0]);
    const limpiar = screen.getByRole('button', { name: 'Limpiar' });
    expect(limpiar).toBeEnabled();

    await user.click(limpiar);
    expect(screen.getByRole('button', { name: /Sin período/ })).toBeInTheDocument();
  });
});
