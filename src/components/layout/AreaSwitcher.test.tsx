import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import AreaSwitcher from './AreaSwitcher';

const { router } = vi.hoisted(() => ({ router: { push: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

beforeEach(() => vi.clearAllMocks());

// El aviso se mostraba con window.confirm. Un diálogo nativo deja la decisión
// fuera de la página: un navegador embebido puede responderlo por su cuenta y
// el cambio de área queda cancelado sin que nadie lo haya pedido.
test('el cambio a registros pide confirmación sin usar el diálogo nativo', async () => {
  const confirmSpy = vi.spyOn(window, 'confirm');
  const user = userEvent.setup();
  render(<AreaSwitcher inRecords={false} analysisHref="/ventas" />);

  await user.click(screen.getByRole('link', { name: 'Ingreso de registros' }));

  expect(confirmSpy).not.toHaveBeenCalled();
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  expect(dialog).toHaveAccessibleName('Cambiar de área');
  expect(router.push).not.toHaveBeenCalled();
});

test('al continuar navega al área de registros', async () => {
  const user = userEvent.setup();
  render(<AreaSwitcher inRecords={false} analysisHref="/ventas" />);

  await user.click(screen.getByRole('link', { name: 'Ingreso de registros' }));
  await user.click(await screen.findByRole('button', { name: 'Continuar' }));

  expect(router.push).toHaveBeenCalledWith('/registros');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('al cancelar no navega y devuelve el foco al enlace', async () => {
  const user = userEvent.setup();
  render(<AreaSwitcher inRecords={false} analysisHref="/ventas" />);
  const link = screen.getByRole('link', { name: 'Ingreso de registros' });

  await user.click(link);
  await user.click(await screen.findByRole('button', { name: 'Cancelar' }));

  expect(router.push).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(link).toHaveFocus();
});

test('Escape cierra el aviso sin cambiar de área', async () => {
  const user = userEvent.setup();
  render(<AreaSwitcher inRecords={false} analysisHref="/ventas" />);

  await user.click(screen.getByRole('link', { name: 'Ingreso de registros' }));
  await screen.findByRole('dialog');
  await user.keyboard('{Escape}');

  expect(router.push).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

// Solo el paso hacia registros reinicia filtros de análisis, así que es el
// único que advierte; volver al análisis no debe estorbar.
test('volver al análisis no pide confirmación', async () => {
  const user = userEvent.setup();
  render(<AreaSwitcher inRecords analysisHref="/ventas" />);

  await user.click(screen.getByRole('link', { name: 'Análisis financiero' }));

  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
