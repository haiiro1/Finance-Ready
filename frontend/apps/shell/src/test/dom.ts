import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

// Minimal DOM helpers for component tests; kept here instead of adding @testing-library.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export async function render(ui: ReactNode) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(ui));
  return {
    container,
    unmount: () => act(() => root.unmount()),
  };
}

/** Lets pending promises, effects and one animation frame settle. */
export const flush = () =>
  act(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  });

export async function click(element: Element) {
  await act(async () => {
    (element as HTMLElement).click();
  });
}

/** Sets a controlled input/select value the way a person typing would. */
export async function change(element: Element, value: string) {
  const prototype =
    element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
  await act(async () => {
    element.dispatchEvent(
      new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }),
    );
  });
}

export function byLabel(root: ParentNode, label: string): HTMLInputElement {
  const labelElement = [...root.querySelectorAll('label')].find((item) =>
    item.textContent?.trim().startsWith(label),
  );
  const control = labelElement && root.querySelector(`#${CSS.escape(labelElement.htmlFor)}`);
  if (!control) throw new Error(`No control labelled "${label}"`);
  return control as HTMLInputElement;
}

export function button(root: ParentNode, text: string | RegExp): HTMLButtonElement {
  const found = [...root.querySelectorAll('button')].find((item) =>
    typeof text === 'string'
      ? item.textContent?.trim() === text
      : text.test(item.textContent ?? ''),
  );
  if (!found) throw new Error(`No button "${text}"`);
  return found;
}

/** A promise the test resolves or rejects by hand, to observe the in-flight state. */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}
