// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { button, click, render } from '../test/dom';
import { SetupSteps } from './SetupSteps';
import { nextSetupStep, parseSetupStep } from './setupSteps';

afterEach(() => {
  document.body.innerHTML = '';
});

test('steps go bank, account, card, movement and then end', () => {
  expect(nextSetupStep('banco')).toBe('cuenta');
  expect(nextSetupStep('cuenta')).toBe('tarjeta');
  expect(nextSetupStep('tarjeta')).toBe('movimiento');
  expect(nextSetupStep('movimiento')).toBeNull();
  expect(parseSetupStep('tarjeta')).toBe('tarjeta');
  expect(parseSetupStep('otro')).toBeNull();
  expect(parseSetupStep(null)).toBeNull();
});

test('shows the current step and its actions', async () => {
  const onAction = vi.fn();
  const onSkip = vi.fn();
  const onExit = vi.fn();
  const { container, unmount } = await render(
    <SetupSteps step="tarjeta" onAction={onAction} onSkip={onSkip} onExit={onExit} />,
  );
  expect(container.textContent).toContain('Paso 3 de 4: Agrega una tarjeta');
  expect(container.querySelector('[aria-current="step"]')?.textContent).toContain('Tarjeta');
  await click(button(container, 'Agregar tarjeta'));
  await click(button(container, 'No tengo tarjeta'));
  await click(button(container, 'Salir de la configuración'));
  expect([onAction, onSkip, onExit].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1]);
  unmount();
});
