// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { FinancialInstitution, LoanObligation } from '@finance-ready/shared-types';
import { button, byLabel, change, click, flush, render } from '../test/dom';
import { OldDebtDialog } from './OldDebtDialog';
import { activateLoan, createCounterparty, createLoan, disburseLoan } from './loansApi';
import { shiftMonths, timesAmount } from './oldDebt';

vi.mock('../banks/banksApi', () => ({ createInstitution: vi.fn(), restoreInstitution: vi.fn() }));
vi.mock('./loansApi', () => ({
  activateLoan: vi.fn(),
  createCounterparty: vi.fn(),
  createLoan: vi.fn(),
  disburseLoan: vi.fn(),
}));

const onSaved = vi.fn();
const bank = { id: 4, name: 'Banco de Chile', archived_at: null } as FinancialInstitution;

beforeEach(() => {
  vi.mocked(createLoan).mockResolvedValue({ id: 8, name: 'Notebook' } as LoanObligation);
  vi.mocked(createCounterparty).mockResolvedValue({
    id: 6,
    alias: 'Cami',
    archived_at: null,
    created_at: '',
    updated_at: '',
  });
});
afterEach(() => {
  vi.resetAllMocks();
  document.body.innerHTML = '';
});

const open = async () =>
  (
    await render(
      <OldDebtDialog
        token="token"
        today="2026-12-28"
        draftKey="1:debt"
        institutions={[bank]}
        counterparties={[]}
        errorMessage={(error) => error.message}
        onUnauthorized={vi.fn()}
        onClose={vi.fn()}
        onSaved={onSaved}
        onFullForm={vi.fn()}
      />,
    )
  ).container;
const save = async (container: Element) => {
  await click(button(container, 'Guardar deuda'));
  await flush();
};
const alert = (container: Element) => container.querySelector('[role=alert]')?.textContent;

test('an old debt keeps only the installments left, and a retry does not create it twice', async () => {
  vi.mocked(disburseLoan).mockRejectedValueOnce({ status: null, message: 'Sin conexión.' });
  const container = await open();
  await change(byLabel(container, '¿A quién le debes?'), 'banco de chile');
  await change(byLabel(container, '¿Por qué?'), 'Notebook');
  await change(byLabel(container, '¿De cuánto es la cuota?'), '41600');
  await change(byLabel(container, '¿Cuántas cuotas son?'), '12');
  await change(byLabel(container, '¿Cuántas ya pagaste?'), '12');
  await change(byLabel(container, '¿Cuándo vence la próxima?'), '2027-01-31');
  await save(container);
  expect(alert(container)).toContain('ya se pagaron todas');
  await change(byLabel(container, '¿Cuántas ya pagaste?'), '3');
  expect(container.querySelector('[role=status]')?.textContent?.replace(/\s/g, ' ')).toBe(
    'Te quedan 9 cuotas, $ 374.400 en total.',
  );
  await save(container);
  expect(alert(container)).toContain('Sin conexión.');
  await save(container);

  expect(createLoan).toHaveBeenCalledTimes(1);
  expect(vi.mocked(createLoan).mock.calls[0][1]).toMatchObject({
    institution_id: 4,
    counterparty_id: null,
    principal: '499200',
    installment_count: 12,
    started_on: '2026-10-31',
    first_due_on: '2026-10-31',
  });
  expect(activateLoan).toHaveBeenCalledWith('token', 8);
  const [first, second] = vi.mocked(disburseLoan).mock.calls;
  expect(second).toEqual(first);
  expect(second[2]).toMatchObject({
    mode: 'opening',
    paid_installments: 3,
    next_due_on: '2027-01-31',
  });
  expect(onSaved).toHaveBeenCalledTimes(1);
});

test('someone who owes me without fixed installments', async () => {
  const container = await open();
  await click(button(container, 'Me deben'));
  await click(button(container, 'Sin cuotas fijas'));
  await change(byLabel(container, '¿Quién te debe?'), 'Cami');
  await change(byLabel(container, '¿Por qué?'), 'Pasajes');
  await change(byLabel(container, '¿Cuánto falta por pagar?'), '80000');
  await save(container);
  expect(vi.mocked(createLoan).mock.calls[0][1]).toMatchObject({
    direction: 'lent',
    counterparty_id: 6,
    principal: '80000',
    installment_count: 1,
    started_on: '2026-12-28',
    first_due_on: null,
  });
  expect(vi.mocked(disburseLoan).mock.calls[0][2]).toMatchObject({
    paid_installments: 0,
    next_due_on: null,
  });
});

test('costs inside the installment stay out of the debt, and closing keeps what was typed', async () => {
  let container = await open();
  await change(byLabel(container, '¿A quién le debes?'), 'Cami');
  await change(byLabel(container, '¿Por qué?'), 'Bici');
  await change(byLabel(container, '¿De cuánto es la cuota?'), '10000');
  await change(byLabel(container, '¿Cuántas cuotas son?'), '6');
  await change(byLabel(container, '¿Cuándo vence la próxima?'), '2027-01-15');
  await change(byLabel(container, 'Interés'), '1500');
  await change(byLabel(container, 'Seguro'), '8500');
  document.body.innerHTML = '';

  container = await open();
  expect(byLabel(container, '¿Por qué?').value).toBe('Bici');
  await save(container);
  expect(alert(container)).toContain('no pueden sumar toda la cuota');
  await change(byLabel(container, 'Seguro'), '500');
  await save(container);
  expect(vi.mocked(createLoan).mock.calls[0][1]).toMatchObject({
    principal: '48000',
    insurance_amount: '500',
    fee_amount: '0',
    other_cost_amount: '1500',
  });

  document.body.innerHTML = '';
  expect(byLabel(await open(), '¿Por qué?').value).toBe('');
});

test('dates clamp to short months and amounts multiply exactly', () => {
  expect(shiftMonths('2027-05-31', -3)).toBe('2027-02-28');
  expect(shiftMonths('2027-01-15', -1)).toBe('2026-12-15');
  expect(timesAmount('45.5', 3)).toBe('136.5');
  expect(timesAmount('0.05', 1)).toBe('0.05');
  expect(timesAmount('41600', 9)).toBe('374400');
});
