import { ChevronIcon } from '../shell/icons';

export type Product = 'account' | 'card' | 'cash';
export type AddStep = 'choose' | Product;

const CHOICES: { product: Product; title: string; detail: string }[] = [
  {
    product: 'account',
    title: 'Una cuenta del banco',
    detail: 'Corriente, vista, CuentaRUT, ahorro o prepago',
  },
  {
    product: 'card',
    title: 'Una tarjeta de crédito',
    detail: 'La de débito no hace falta: usa tu cuenta',
  },
  { product: 'cash', title: 'Plata en efectivo', detail: 'Lo que tienes en la billetera' },
];

export function ProductChoices({ onChoose }: { onChoose: (product: Product) => void }) {
  return (
    <ul className="flex flex-col gap-3">
      {CHOICES.map((choice) => (
        <li key={choice.product}>
          <button
            type="button"
            onClick={() => onChoose(choice.product)}
            className="flex w-full items-center gap-4 rounded-xl border border-input bg-card px-5 py-4 text-left transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-6 sm:py-5 dark:border-white/25"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-semibold text-foreground">{choice.title}</span>
              <span className="block text-muted-foreground">{choice.detail}</span>
            </span>
            <ChevronIcon className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}
