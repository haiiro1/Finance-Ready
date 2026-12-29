/** Column every section uses, with the space between its blocks. */
export const PAGE = 'mx-auto flex w-full max-w-260 flex-col gap-5 lg:gap-8';

const BUTTON =
  'inline-flex items-center justify-center rounded-[10px] text-center font-semibold no-underline transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50';
const OUTLINED = 'border border-input bg-card text-foreground hover:bg-muted dark:border-white/25';

export const BUTTON_PRIMARY = `${BUTTON} min-h-12 bg-primary px-6 py-2 text-primary-foreground hover:bg-primary/90`;
export const BUTTON_SECONDARY = `${BUTTON} min-h-12 px-6 py-2 ${OUTLINED}`;
/** For the action of a row, such as "Pagar" or "Editar". */
export const BUTTON_ROW = `${BUTTON} min-h-11 px-4 py-2 text-[15px] ${OUTLINED}`;
export const BUTTON_TEXT =
  'min-h-11 rounded font-semibold text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 dark:text-teal-300';

export const INPUT =
  'h-12 w-full rounded-[10px] border border-input bg-card px-4 font-medium text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/25';
/** The main amount of a form. */
export const INPUT_AMOUNT =
  'h-16 w-full rounded-[10px] border border-input bg-card px-4 text-3xl font-semibold tabular-nums text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50 dark:border-white/25';
