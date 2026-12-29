import { usePageTitle } from '../seo/usePageTitle';
import { SiteFooter } from './SiteFooter';
import { SiteHeader } from './SiteHeader';

export function PrivacyPage() {
  usePageTitle('Política de privacidad');

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <SiteHeader />

      <main id="main-content" className="mx-auto w-full max-w-2xl flex-1 px-5 py-10 sm:px-8">
        {/* Borrador notice */}
        <div
          role="note"
          className="mb-8 rounded-[10px] bg-amber-50 px-4 py-3 text-[15px] font-medium text-amber-800 dark:bg-amber-950/30 dark:text-amber-400"
        >
          Borrador informativo, pendiente de revisión legal. Este documento no constituye una
          política de privacidad aprobada ni tiene efectos jurídicos vinculantes.
        </div>

        <h1 className="text-3xl font-semibold tracking-tight lg:text-4xl">
          Política de privacidad
        </h1>

        <div className="mt-8 flex flex-col gap-8 leading-relaxed">
          <section>
            <h2 className="mb-2 text-xl font-semibold">1. Información de cuenta</h2>
            <p>
              Al crear una cuenta registras correo electrónico y, opcionalmente, nombre. Estos datos
              son necesarios para identificarte dentro de la plataforma. Las contraseñas se
              almacenan mediante funciones de hash; no se guardan en texto plano.
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-xl font-semibold">2. Datos financieros</h2>
            <p>
              Cuando las funciones estén disponibles, el producto está previsto para permitir el
              registro de ingresos, gastos, categorías, productos financieros y obligaciones. El
              tratamiento concreto de esos datos, su base legal y sus propósitos están pendientes de
              definición en la política aprobada.
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-xl font-semibold">3. Finalidad prevista del servicio</h2>
            <p>
              Finance Ready está diseñado como herramienta de observación personal. La finalidad del
              tratamiento, los terceros y proveedores de infraestructura involucrados, y las
              garantías aplicables están pendientes de inventariar y documentar antes de la
              publicación de la política aprobada.
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-xl font-semibold">4. Seguridad y acceso</h2>
            <p>
              Implementamos controles de acceso autenticado y prácticas razonables de seguridad. No
              garantizamos la ausencia absoluta de incidentes. El acceso a los datos está
              restringido a tu cuenta mediante token de sesión.
            </p>
          </section>

          <section id="cookies">
            <h2 className="mb-2 text-xl font-semibold">5. Cookies y almacenamiento local</h2>
            <p>
              Finance Ready guarda en tu navegador (localStorage) solo lo necesario para funcionar:
              el token de sesión y los datos básicos de tu cuenta mientras tienes la sesión abierta,
              tu preferencia de tema (claro u oscuro) y tu elección sobre el aviso de cookies. No
              usamos cookies de publicidad ni compartimos estos datos con terceros con fines
              comerciales.
            </p>
            <p className="mt-2">
              Si en el futuro se habilita analítica de uso, solo se activará después de que la
              aceptes en el aviso de cookies, y podrás rechazarla sin perder acceso al servicio.
              Puedes borrar estos datos en cualquier momento cerrando sesión o limpiando el
              almacenamiento del sitio desde tu navegador.
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-xl font-semibold">6. Derechos y canales</h2>
            <p>
              Los derechos aplicables sobre los datos tratados por el servicio y los canales
              formales para ejercerlos están pendientes de definición y publicación. Se establecerán
              en la política aprobada junto con los mecanismos de contacto disponibles en ese
              momento.
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-xl font-semibold">7. Cambios a esta política</h2>
            <p>
              Esta política puede cambiar. Cuando exista una versión aprobada, se publicará con
              fecha de vigencia y, si el cambio es significativo, se notificará por los canales
              disponibles en ese momento.
            </p>
          </section>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
