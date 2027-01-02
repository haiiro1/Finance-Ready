// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import type {
  FinancialAccount,
  Subscription,
  SubscriptionParticipant,
  SubscriptionResponsibility,
  SubscriptionShareRule,
} from '@finance-ready/shared-types';
import { button, byLabel, change, click, flush, render } from '../test/dom';
import { SharedPaymentsPanel, ShareRuleSection } from './SharedPayments';
import {
  createParticipant,
  getShareRule,
  listParticipants,
  listResponsibilities,
  reimburse,
  setShareRule,
} from '../subscriptions/subscriptionsApi';

vi.mock('../subscriptions/subscriptionsApi', () => ({
  listParticipants: vi.fn(),
  listResponsibilities: vi.fn(),
  getShareRule: vi.fn(),
  setShareRule: vi.fn(),
  createParticipant: vi.fn(),
  renameParticipant: vi.fn(),
  archiveParticipant: vi.fn(),
  reimburse: vi.fn(),
}));

const ana = {
  id: 5,
  alias: 'Ana',
  created_at: '',
  updated_at: '',
  archived_at: null,
};
const owed: SubscriptionResponsibility = {
  id: 7,
  subscription_id: 1,
  subscription_name: 'Streaming',
  renewal_id: 3,
  due_on: '2026-12-20',
  participant_id: 5,
  participant_alias: 'Ana',
  amount: '3333',
  reimbursed_amount: '2000',
  pending_amount: '1333',
  currency: 'CLP',
  status: 'pending',
  created_at: '',
};
const accounts = [
  { id: 1, name: 'Cuenta CLP', currency: 'CLP', archived_at: null },
  { id: 2, name: 'Cuenta USD', currency: 'USD', archived_at: null },
] as FinancialAccount[];
const plain = (value: string | null) => (value ?? '').replace(/\s/g, '');
const unauthorized = () => undefined;

afterEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

test('pending shares show what is owed and a retried reimbursement keeps its key', async () => {
  vi.mocked(listParticipants).mockResolvedValue({ items: [ana] });
  vi.mocked(listResponsibilities).mockResolvedValue({ items: [owed] });
  vi.mocked(reimburse)
    .mockRejectedValueOnce({ status: 503, code: 'x', message: '', field: null })
    .mockResolvedValueOnce({ id: 1, event_id: 9, amount: '1333', responsibility: owed });
  const { container } = await render(
    <SharedPaymentsPanel
      token="t"
      accounts={accounts}
      version="v"
      upcoming={[]}
      onUnauthorized={unauthorized}
    />,
  );
  await flush();
  expect(listResponsibilities).toHaveBeenCalledWith('t', 'pending');
  expect(plain(container.textContent)).toContain('Tedebe$1.333');
  expect(plain(container.textContent)).toContain('yapagó$2.000');

  await click(button(container, 'Registrar pago'));
  const dialog = document.querySelector('[role="dialog"]')!;
  const options = [...dialog.querySelectorAll('option')].map((option) => option.textContent);
  expect(options).toEqual(['Cuenta CLP', 'Cuenta USD (USD)']);
  expect(dialog.textContent?.replace(/\s/g, '')).toContain('Falta$1.333');
  const submit = [...dialog.querySelectorAll('button')].find(
    (item) => item.textContent === 'Registrar pago',
  )!;
  await click(submit);
  await flush();
  expect(dialog.querySelector('[role="alert"]')).not.toBeNull();
  await click(submit);
  await flush();
  const [first, second] = vi.mocked(reimburse).mock.calls;
  expect(first[2]).toMatchObject({ account_id: 1, amount: '1333' });
  expect(second[2].idempotency_key).toBe(first[2].idempotency_key);
  expect(container.textContent).toContain('Registraste que Ana te pagó');
  expect(listResponsibilities).toHaveBeenCalledTimes(2);
});

test('a share owed in USD is received in a CLP account with both amounts', async () => {
  const usd = { ...owed, amount: '9.76', reimbursed_amount: '0', pending_amount: '9.76' };
  vi.mocked(listParticipants).mockResolvedValue({ items: [ana] });
  vi.mocked(listResponsibilities).mockResolvedValue({ items: [{ ...usd, currency: 'USD' }] });
  vi.mocked(reimburse).mockResolvedValue({} as never);
  const { container } = await render(
    <SharedPaymentsPanel
      token="t"
      accounts={[accounts[0]]}
      version="v"
      upcoming={[]}
      onUnauthorized={unauthorized}
    />,
  );
  await flush();
  await click(button(container, 'Registrar pago'));
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  await click(button(dialog, 'Registrar pago'));
  expect(dialog.textContent).toContain('Escribe cuánto llegó a tu cuenta.');
  expect(reimburse).not.toHaveBeenCalled();

  await change(byLabel(dialog, 'Cuánto llegó a tu cuenta (CLP)'), '9760');
  expect(plain(dialog.textContent)).toContain('Tipodecambio:$1.000porUSD');
  await click(button(dialog, 'Registrar pago'));
  await flush();
  expect(vi.mocked(reimburse).mock.calls[0][2]).toMatchObject({
    account_id: 1,
    amount: '9.76',
    account_amount: '9760',
  });
  expect(plain(container.textContent)).toContain('tepagóUS$9,76yrecibiste$9.760.');
});

test('when nobody owes anything, it shows what the next shared charges will leave', async () => {
  vi.mocked(listParticipants).mockResolvedValue({ items: [] });
  vi.mocked(listResponsibilities).mockResolvedValue({ items: [] });
  const upcoming = [
    {
      subscription_id: 1,
      name: 'Netflix',
      currency: 'CLP' as const,
      due_on: '2099-01-08',
      parts: [{ alias: 'Ana', amount: '6995' }],
    },
  ];
  const { container } = await render(
    <SharedPaymentsPanel
      token="t"
      accounts={accounts}
      version="v"
      upcoming={upcoming}
      onUnauthorized={unauthorized}
    />,
  );
  await flush();
  expect(container.textContent).toContain('te deberán');
  expect(plain(container.textContent)).toContain('NetflixCobrodel');
  expect(plain(container.textContent)).toContain('Ana$6.995');
});

test('adding a person sends only the alias', async () => {
  vi.mocked(listParticipants).mockResolvedValue({ items: [] });
  vi.mocked(listResponsibilities).mockResolvedValue({ items: [] });
  vi.mocked(createParticipant).mockResolvedValue(ana);
  const { container } = await render(
    <SharedPaymentsPanel
      token="t"
      accounts={accounts}
      version="v"
      upcoming={[]}
      onUnauthorized={unauthorized}
    />,
  );
  await flush();
  expect(container.textContent).toContain('Nadie te debe nada');
  await click(button(container, 'Personas'));
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  await change(dialog.querySelector('input[placeholder="Ej: Ana"]')!, '  Ana  ');
  await click(button(dialog, 'Agregar'));
  await flush();
  expect(createParticipant).toHaveBeenCalledWith('t', 'Ana');
});

test('the split rule is edited as parts and saved for future payments', async () => {
  const saved = {
    subscription_id: 1,
    owner_weight: 1,
    shares: [{ participant_id: 5, alias: 'Ana', weight: 2 }],
  };
  vi.mocked(getShareRule)
    .mockResolvedValueOnce({ subscription_id: 1, owner_weight: 1, shares: [] })
    .mockResolvedValue(saved);
  vi.mocked(listParticipants).mockResolvedValue({ items: [ana] });
  vi.mocked(setShareRule).mockResolvedValue(saved);
  const onSaved = vi.fn();
  const subscription = {
    id: 1,
    status: 'active',
    archived_at: null,
    amount: '9000',
    currency: 'CLP',
  } as Subscription;
  const { container } = await render(
    <ShareRuleSection
      token="t"
      subscription={subscription}
      onSaved={onSaved}
      onUnauthorized={unauthorized}
    />,
  );
  await flush();
  expect(container.textContent).toContain('La pagas completa tú');
  await click(button(container, 'Repartir'));
  await click(button(container, 'Incluir'));
  const weight = [...container.querySelectorAll('input[type="number"]')][1];
  await change(weight, '2');
  expect(plain(container.textContent)).toContain('Tú$3.000');
  expect(plain(container.textContent)).toContain('Ana$6.000');
  await click(button(container, 'Guardar reparto'));
  await flush();
  expect(setShareRule).toHaveBeenCalledWith('t', 1, {
    owner_weight: 1,
    shares: [{ participant_id: 5, weight: 2 }],
  });
  expect(onSaved).toHaveBeenCalled();
  expect(plain(container.textContent)).toContain('Ana2partesde3');
});

test('the owner can stay out of the split when it is only charged to their card', async () => {
  const ana = { id: 5, alias: 'Ana', archived_at: null } as SubscriptionParticipant;
  const saved: SubscriptionShareRule = {
    subscription_id: 1,
    owner_weight: 0,
    shares: [{ participant_id: 5, alias: 'Ana', weight: 1 }],
  };
  vi.mocked(getShareRule)
    .mockResolvedValueOnce({ subscription_id: 1, owner_weight: 1, shares: [] })
    .mockResolvedValue(saved);
  vi.mocked(listParticipants).mockResolvedValue({ items: [ana] });
  vi.mocked(setShareRule).mockResolvedValue(saved);
  const subscription = {
    id: 1,
    status: 'active',
    archived_at: null,
    amount: '9000',
    currency: 'CLP',
  } as Subscription;
  const { container } = await render(
    <ShareRuleSection
      token="t"
      subscription={subscription}
      onSaved={() => undefined}
      onUnauthorized={unauthorized}
    />,
  );
  await flush();
  await click(button(container, 'Repartir'));
  const checkbox = (text: string) =>
    [...container.querySelectorAll('label')]
      .find((label) => label.textContent?.includes(text))!
      .querySelector('input')!;
  await click(checkbox('Yo también pago una parte'));
  await click(button(container, 'Incluir'));
  await click(button(container, 'Guardar reparto'));
  await flush();
  expect(setShareRule).toHaveBeenCalledWith('t', 1, {
    owner_weight: 0,
    shares: [{ participant_id: 5, weight: 1 }],
  });
  expect(container.textContent).toContain('No pagas');
});
