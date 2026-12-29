import type { FinancialInstitution } from '@finance-ready/shared-types';

export type BankBrand =
  | 'banco_chile'
  | 'banco_estado'
  | 'santander'
  | 'bci'
  | 'itau'
  | 'scotiabank'
  | 'falabella'
  | 'ripley'
  | 'security'
  | 'bice'
  | 'mercado_pago'
  | 'mach'
  | 'tenpo'
  | 'generic';

export const BANK_LOGOS: Partial<Record<BankBrand, { src: string; alt: string }>> = {
  banco_chile: {
    src: '/bank-logos/banco-de-chile.svg',
    alt: 'Logo Banco de Chile',
  },
  banco_estado: {
    src: '/bank-logos/bancoestado.webp',
    alt: 'Logo BancoEstado',
  },
  santander: {
    src: '/bank-logos/santander.svg',
    alt: 'Logo Santander',
  },
  bci: {
    src: '/bank-logos/bci.svg',
    alt: 'Logo BCI',
  },
  itau: {
    src: '/bank-logos/itau.webp',
    alt: 'Logo Itaú',
  },
  scotiabank: {
    src: '/bank-logos/scotiabank.svg',
    alt: 'Logo Scotiabank',
  },
  falabella: {
    src: '/bank-logos/banco-falabella.svg',
    alt: 'Logo Banco Falabella',
  },
  mercado_pago: {
    src: '/bank-logos/mercado-pago.jpeg',
    alt: 'Logo Mercado Pago',
  },
  mach: {
    src: '/bank-logos/mach.png',
    alt: 'Logo MACH',
  },
  tenpo: {
    src: '/bank-logos/tenpo.jpg',
    alt: 'Logo Tenpo',
  },
};

export function normalizeBankName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function detectBankBrand(name: string, alias = ''): BankBrand {
  const value = normalizeBankName(`${name} ${alias}`);
  if (value.includes('banco estado') || value.includes('bancoestado')) return 'banco_estado';
  if (value.includes('banco de chile') || value.includes('edwards')) return 'banco_chile';
  if (value.includes('santander')) return 'santander';
  if (/\bbci\b/.test(value) || value.includes('credito e inversiones')) return 'bci';
  if (value.includes('itau')) return 'itau';
  if (value.includes('scotiabank') || value.includes('scotia')) return 'scotiabank';
  if (value.includes('falabella')) return 'falabella';
  if (value.includes('ripley')) return 'ripley';
  if (value.includes('security')) return 'security';
  if (/\bbice\b/.test(value)) return 'bice';
  if (value.includes('mercado pago')) return 'mercado_pago';
  if (value.includes('mach')) return 'mach';
  if (/\btenpo\b/.test(value)) return 'tenpo';
  return 'generic';
}

export function institutionInitials(name: string): string {
  const words = normalizeBankName(name)
    .split(' ')
    .filter((word) => word && !['banco', 'de', 'del', 'the'].includes(word));
  return (
    words.length > 1 ? `${words[0][0]}${words[1][0]}` : words[0]?.slice(0, 2) || 'FR'
  ).toUpperCase();
}

/** Banks offered as tiles, in this order, before "Otro banco". */
export const COMMON_BANKS = [
  'Banco de Chile',
  'BancoEstado',
  'Santander',
  'BCI',
  'Falabella',
  'Scotiabank',
  'Itaú',
];

/** Suggestions while typing another bank or app; any other name is accepted too. */
export const OTHER_BANKS = [
  'Banco Ripley',
  'Banco Security',
  'BICE',
  'Banco Consorcio',
  'Banco Internacional',
  'Coopeuch',
  'Mercado Pago',
  'Tenpo',
  'MACH',
];

/**
 * The institution the user already has for that bank, so adding an account never repeats it.
 * Same name first, then same known brand; active ones win over archived ones.
 */
export function findInstitution(
  institutions: FinancialInstitution[],
  name: string,
): FinancialInstitution | null {
  const wanted = normalizeBankName(name);
  const brand = detectBankBrand(name);
  const byPriority = [...institutions].sort(
    (left, right) => Number(left.archived_at !== null) - Number(right.archived_at !== null),
  );
  return (
    byPriority.find((item) => normalizeBankName(item.name) === wanted) ??
    (brand === 'generic'
      ? undefined
      : byPriority.find((item) => detectBankBrand(item.name) === brand)) ??
    null
  );
}

/** First free name: the plain one, then with the bank, then numbered. Names are unique per user. */
export function freeName(base: string, bankName: string, taken: string[]): string {
  const used = new Set(taken.map((name) => name.trim().toLowerCase()));
  const withBank = bankName ? `${base} ${bankName}` : base;
  for (const candidate of [base, withBank]) {
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  let number = 2;
  while (used.has(`${withBank} ${number}`.toLowerCase())) number += 1;
  return `${withBank} ${number}`;
}
