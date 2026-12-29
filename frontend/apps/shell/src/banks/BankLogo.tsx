import { useState } from 'react';
import { BANK_LOGOS, detectBankBrand, institutionInitials } from './bankBrands';

/** Bank mark: its logo when we have one, otherwise its initials. The name always goes beside it. */
export function BankLogo({ name, className = 'h-10 w-10' }: { name: string; className?: string }) {
  const logo = BANK_LOGOS[detectBankBrand(name)];
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (logo && failedSrc !== logo.src) {
    return (
      <span
        className={`flex shrink-0 items-center justify-center rounded-lg bg-white p-0.5 ${className}`}
      >
        <img
          src={logo.src}
          alt=""
          decoding="async"
          onError={() => setFailedSrc(logo.src)}
          className="max-h-full max-w-full object-contain"
        />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-lg bg-accent text-sm font-semibold text-accent-foreground dark:bg-teal-950/40 dark:text-teal-300 ${className}`}
    >
      {institutionInitials(name)}
    </span>
  );
}
