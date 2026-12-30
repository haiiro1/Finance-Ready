// @vitest-environment jsdom
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { button, byLabel, click, flush, render } from '../test/dom';
import { confirmPasswordReset, register } from './authApi';
import { LoginPage } from './LoginPage';
import { RegisterPage } from './RegisterPage';
import { ResetPasswordPage } from './ResetPasswordPage';

const login = vi.hoisted(() => vi.fn());
vi.mock('./useAuth', () => ({
  useAuth: () => ({ isAuthenticated: false, isLoading: false, login }),
}));
vi.mock('./authApi', async (original) => ({
  ...(await original<typeof import('./authApi')>()),
  register: vi.fn(),
  confirmPasswordReset: vi.fn(),
}));

const submit = async (page: ParentNode) => {
  await act(async () => {
    page
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await flush();
};
const open = async (page: React.ReactNode) =>
  (await render(<MemoryRouter>{page}</MemoryRouter>)).container;

afterEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

test('the password can be seen while it is typed', async () => {
  const page = await open(<LoginPage />);
  const input = byLabel(page, 'Contraseña');
  expect(input.type).toBe('password');
  await click(button(page, 'Mostrar'));
  expect(input.type).toBe('text');
  await click(button(page, 'Ocultar'));
  expect(input.type).toBe('password');
});

test('an unconfirmed email leads to the code page', async () => {
  login.mockRejectedValue(new Error('Primero confirma tu correo.'));
  const page = await open(<LoginPage />);
  byLabel(page, 'Correo').value = 'dani@example.com';
  await submit(page);
  const alert = page.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain('Primero confirma tu correo.');
  expect(alert?.querySelector('a')?.getAttribute('href')).toBe('/verify-email');
});

test('a different confirmation creates nothing', async () => {
  const page = await open(<RegisterPage />);
  byLabel(page, 'Correo').value = 'dani@example.com';
  byLabel(page, 'Contraseña').value = 'Prueba12345';
  byLabel(page, 'Confirmar contraseña').value = 'Prueba12346';
  await submit(page);
  expect(register).not.toHaveBeenCalled();
  expect(page.querySelector('[role="alert"]')?.textContent).toContain('no coinciden');
});

test('sends the password and its confirmation to the API', async () => {
  vi.mocked(register).mockRejectedValue(new Error('Ya hay una cuenta con ese correo.'));
  const page = await open(<RegisterPage />);
  byLabel(page, 'Correo').value = 'dani@example.com';
  byLabel(page, 'Contraseña').value = 'Prueba12345';
  byLabel(page, 'Confirmar contraseña').value = 'Prueba12345';
  await submit(page);
  expect(register).toHaveBeenCalledWith({
    email: 'dani@example.com',
    password: 'Prueba12345',
    password_confirmation: 'Prueba12345',
    full_name: undefined,
  });
  expect(page.querySelector('[role="alert"]')?.textContent).toContain('Ya hay una cuenta');
});

test('a bot that fills the hidden field creates nothing', async () => {
  const page = await open(<RegisterPage />);
  page.querySelector<HTMLInputElement>('#website')!.value = 'spam';
  await submit(page);
  expect(register).not.toHaveBeenCalled();
});

test('changes the password with the code from the email', async () => {
  vi.mocked(confirmPasswordReset).mockResolvedValue(undefined as never);
  const page = await open(<ResetPasswordPage />);
  byLabel(page, 'Correo').value = 'dani@example.com';
  byLabel(page, 'Código').value = ' 123456 ';
  byLabel(page, 'Contraseña nueva').value = 'Nueva12345';
  await submit(page);
  expect(confirmPasswordReset).toHaveBeenCalledWith({
    email: 'dani@example.com',
    code: '123456',
    new_password: 'Nueva12345',
    new_password_confirmation: 'Nueva12345',
  });
  expect(page.querySelector('h1')?.textContent).toBe('Contraseña cambiada');
});
