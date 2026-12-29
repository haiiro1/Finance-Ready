import { usePageTitle } from '../seo/usePageTitle';
import { SiteFooter } from './SiteFooter';
import { SiteHeader } from './SiteHeader';

export function TermsPage() {
  usePageTitle('Términos de servicio');

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <SiteHeader />

      <main id="main-content" className="mx-auto w-full max-w-2xl flex-1 px-5 py-10 sm:px-8">
        {/* Borrador notice */}
        <div
          role="note"
          className="mb-8 rounded-[10px] bg-amber-50 px-4 py-3 text-[15px] font-medium text-amber-800 dark:bg-amber-950/30 dark:text-amber-400"
        >
          Borrador informativo, pendiente de revisión legal. Este texto no constituye un contrato de
          servicio aprobado ni establece obligaciones jurídicas vinculantes entre las partes.
        </div>

        <h1 className="text-3xl font-semibold tracking-tight lg:text-4xl">Términos de servicio</h1>

        <div className="mt-8 flex flex-col gap-8 leading-relaxed">
          <section>
            <h2 className="mb-2 text-xl font-semibold">1. Naturaleza del servicio</h2>
            <p>
              Finance Ready es una herramienta de registro y observación de finanzas personales. No
              ofrece asesoría financiera, contable ni legal. Las decisiones que tomes con la
              información registrada son de tu exclusiva responsabilidad.
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-xl font-semibold">2. Tu cuenta y credenciales</h2>
            <p>
              Eres responsable de mantener la confidencialidad de tu contraseña y de las actividades
              realizadas desde tu sesión. Si sospechas acceso no autorizado, debes cambiar tu
              contraseña de inmediato.
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-xl font-semibold">3. Uso aceptable</h2>
            <p>
              El servicio es de uso personal. No está permitido usarlo para actividades ilegales,
              intentar vulnerar la seguridad del sistema, extraer datos de otros usuarios ni
              interferir con la disponibilidad del servicio.
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-xl font-semibold">4. Ausencia de asesoría</h2>
            <p>
              Finance Ready no es un asesor financiero. El contenido que veas en la plataforma
              refleja únicamente los datos que tú registras y no representa una recomendación de
              inversión, crédito o acción financiera de ningún tipo.
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-xl font-semibold">5. Limitaciones</h2>
            <p>
              Las limitaciones de responsabilidad aplicables al servicio están pendientes de
              revisión legal y se publicarán cuando exista una versión aprobada. El servicio se
              provee en su estado actual y puede modificarse o interrumpirse.
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-xl font-semibold">6. Cambios futuros</h2>
            <p>
              Estos términos pueden cambiar. La relación entre el uso del servicio y la aceptación
              formal de términos, incluyendo versionado y registro de consentimiento, será definida
              en una etapa posterior del producto.
            </p>
          </section>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
