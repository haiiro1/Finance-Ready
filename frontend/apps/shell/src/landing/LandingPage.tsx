import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/useAuth';
import { usePageTitle } from '../seo/usePageTitle';
import { Mascot } from '../shell/Mascot';
import { SiteFooter } from './SiteFooter';
import { SiteHeader } from './SiteHeader';

export function LandingPage() {
  usePageTitle();

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <div className="bg-primary text-primary-foreground">
        <SiteHeader onPrimary />
        <section className="mx-auto flex w-full max-w-292 flex-col items-center gap-10 px-5 pb-12 pt-8 sm:px-8 md:flex-row md:gap-12 md:pb-14 md:pt-10">
          <div className="flex flex-col items-start gap-6 md:flex-1">
            <h1 className="text-[clamp(2.5rem,5.6vw,4.5rem)] font-semibold leading-[1.02] tracking-[-0.01em] text-balance">
              Que la cuota no te pille de sorpresa
            </h1>
            <p className="max-w-115 text-lg sm:text-[21px]">
              Anota lo que tienes, lo que debes y lo que te deben. El mapache te dice si te alcanza.
            </p>
            <StartLink className="h-14 bg-straw px-8 text-lg text-straw-foreground hover:bg-straw/90 focus-visible:ring-primary-foreground focus-visible:ring-offset-primary" />
          </div>
          <img
            src="/mapache.webp"
            width={477}
            height={418}
            alt="El mapache de Finance Ready, con sombrero de paja y una moneda"
            fetchPriority="high"
            className="h-auto w-56 sm:w-72 md:w-[40%] md:max-w-110"
          />
        </section>
      </div>

      <main
        id="main-content"
        className="mx-auto flex w-full max-w-292 flex-col gap-16 px-5 py-16 sm:px-8 md:gap-24 md:py-24"
      >
        <Question
          title="¿Qué se viene?"
          text="Tarjeta, cuotas y suscripciones en una sola lista, ordenadas por fecha."
        >
          <Example
            rows={[
              ['5 ene', 'Gimnasio', 'Sale de tu CuentaRUT', '$\u00a024.900'],
              ['10 ene', 'Pago de la tarjeta', 'Visa, Banco de Chile', '$\u00a0186.000'],
              ['15 ene', 'Computador', 'Cuota 4 de 12', '$\u00a041.600'],
            ]}
          />
        </Question>

        <Question
          title="¿Me alcanza?"
          text="A lo que tienes en tus cuentas le restamos el próximo pago de la tarjeta."
          reversed
        >
          <Example
            rows={[
              [
                null,
                'Tienes en tus cuentas',
                'CuentaRUT, cuenta corriente y efectivo',
                '$\u00a0412.300',
              ],
              [null, 'Pago de la tarjeta', 'El 10 de enero', '−\u00a0$\u00a0186.000'],
            ]}
          />
          <div className="flex justify-end border-t py-4">
            <Mascot text={'Te alcanza y te quedan $\u00a0226.300.'} />
          </div>
        </Question>

        <Question
          title="¿Quién me debe?"
          text="Le prestaste plata a alguien. Lo anotas una vez y queda pendiente hasta que te pague."
        >
          <Example rows={[[null, 'Cami', 'Entradas para el concierto', '$\u00a045.000']]} />
        </Question>
      </main>

      <section className="bg-straw text-straw-foreground">
        <div className="mx-auto flex w-full max-w-292 flex-col items-start gap-6 px-5 py-12 sm:px-8 md:flex-row md:items-center md:justify-between md:py-14">
          <h2 className="max-w-160 text-[26px] font-semibold leading-[1.15] text-balance sm:text-[34px]">
            Nunca te pedimos la clave del banco. Tú anotas, nadie se conecta a tus cuentas.
          </h2>
          <StartLink className="h-14 flex-none bg-primary px-6 text-primary-foreground hover:bg-primary/90 focus-visible:ring-primary focus-visible:ring-offset-straw" />
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}

function StartLink({ className }: { className: string }) {
  const { isAuthenticated, isLoading } = useAuth();
  return (
    <Link
      to={isAuthenticated ? '/dashboard' : '/register'}
      className={`inline-flex items-center justify-center whitespace-nowrap rounded-[10px] font-semibold no-underline transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
        isLoading ? 'invisible' : ''
      } ${className}`}
    >
      {isAuthenticated ? 'Ir a mi cuenta' : 'Crear cuenta'}
    </Link>
  );
}

function Question({
  title,
  text,
  reversed = false,
  children,
}: {
  title: string;
  text: string;
  reversed?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      className={`flex flex-col gap-6 md:items-center md:gap-18 ${reversed ? 'md:flex-row-reverse' : 'md:flex-row'}`}
    >
      <div className="flex flex-col gap-3 md:flex-1">
        <h2 className="text-3xl font-semibold leading-[1.1] md:text-[40px]">{title}</h2>
        <p className="max-w-110 text-[17px] text-muted-foreground md:text-[19px]">{text}</p>
      </div>
      <div className="min-w-0 rounded-2xl bg-card px-5 py-3 sm:px-7 md:flex-[1.25]">{children}</div>
    </section>
  );
}

type ExampleRow = [date: string | null, title: string, detail: string, amount: string];

function Example({ rows }: { rows: ExampleRow[] }) {
  return (
    <ul className="divide-y">
      {rows.map(([date, title, detail, amount]) => (
        <li key={title} className="flex items-center gap-3 py-4 sm:gap-5">
          {date && (
            <span className="w-14 flex-none text-[15px] font-semibold sm:w-18 sm:text-base">
              {date}
            </span>
          )}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="font-semibold sm:text-[17px]">{title}</span>
            <span className="text-[15px] text-muted-foreground">{detail}</span>
          </span>
          <span className="flex-none whitespace-nowrap font-semibold tabular-nums sm:text-lg">
            {amount}
          </span>
        </li>
      ))}
    </ul>
  );
}
