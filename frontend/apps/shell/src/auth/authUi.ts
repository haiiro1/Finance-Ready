export const AUTH_SUBMIT =
  'inline-flex h-12 w-full items-center justify-center rounded-[10px] bg-primary px-6 font-semibold text-primary-foreground no-underline transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

export const AUTH_LINK =
  'rounded-sm font-semibold text-primary underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 dark:text-teal-300';

export const PASSWORD_RULES = {
  minLength: 8,
  maxLength: 128,
  pattern: '(?=.*\\p{L})(?=.*\\d).{8,}',
  title: 'Usa al menos 8 caracteres, con al menos una letra y un número',
};
