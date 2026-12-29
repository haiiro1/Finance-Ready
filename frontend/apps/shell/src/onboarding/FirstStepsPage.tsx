import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { completeOnboarding } from '../auth/authApi';
import { useAuth } from '../auth/useAuth';
import { ProductChoices } from '../bancos-tarjetas/ProductChoices';
import type { Product } from '../bancos-tarjetas/ProductChoices';
import { usePageTitle } from '../seo/usePageTitle';
import { BUTTON_TEXT, PAGE } from '../shell/classes';

const DESTINATION: Record<Product, string> = {
  account: '/bancos-tarjetas?configurar=cuenta',
  card: '/bancos-tarjetas?configurar=tarjeta',
  cash: '/bancos-tarjetas?agregar=efectivo',
};

/**
 * First page of a new user, and the guide anyone can open again later.
 * Choosing something or skipping it saves that the user has been through it.
 */
export function FirstStepsPage() {
  usePageTitle('Primeros pasos', { noindex: true });
  const { user, token, updateUser } = useAuth();
  const navigate = useNavigate();

  const leaveTo = useCallback(
    (path: string) => {
      // If saving fails the page only greets the user again the next time the app opens.
      if (token && user?.onboarding_completed === false)
        completeOnboarding(token).then(updateUser, () => undefined);
      navigate(path);
    },
    [token, user, updateUser, navigate],
  );

  return (
    <div className={`${PAGE} lg:pt-8`}>
      <header className="flex flex-col gap-6 lg:flex-row lg:items-center lg:gap-14">
        <img
          src="/mapache.webp"
          alt=""
          width={477}
          height={418}
          className="h-auto w-36 flex-none self-center lg:w-56"
        />
        <div>
          <h1 className="text-[34px] font-semibold leading-[1.1] tracking-tight text-foreground lg:text-[44px]">
            Partamos por lo que tienes
          </h1>
          <p className="mt-2 text-[17px] text-muted-foreground lg:mt-3 lg:text-[19px]">
            Con una sola cuenta ya puedo decirte cuánto te queda y qué viene. El resto lo agregas
            cuando quieras.
          </p>
        </div>
      </header>
      <ProductChoices onChoose={(product) => leaveTo(DESTINATION[product])} />
      <button
        type="button"
        onClick={() => leaveTo('/dashboard')}
        className={`self-start underline ${BUTTON_TEXT}`}
      >
        Prefiero mirar primero
      </button>
    </div>
  );
}
