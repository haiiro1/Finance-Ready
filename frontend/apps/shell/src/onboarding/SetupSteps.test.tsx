// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { button, click, render } from '../test/dom';
import { SetupSteps } from './SetupSteps';
import { nextSetupStep, parseSetupStep } from './setupFlow';

afterEach(() => {
  document.body.innerHTML = '';
});

test('steps go account, card, movement and then end', () => {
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
  expect(container.textContent).toContain('Paso 2 de 3');
  expect(container.querySelector('h2')?.textContent).toBe('Agrega una tarjeta de crédito');
  await click(button(container, 'Agregar tarjeta'));
  await click(button(container, 'No tengo tarjeta'));
  await click(button(container, 'Cerrar'));
  expect([onAction, onSkip, onExit].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1]);
  unmount();
});
