import { lazy, Suspense, type ComponentType } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from './auth/ProtectedRoute';
import { LandingPage } from './landing/LandingPage';
import { NotFoundPage } from './landing/NotFoundPage';
import { CookieNotice } from './consent/CookieNotice';

// Carga diferida: la landing se sirve sin descargar el código del resto de la app.
const named = <T extends string>(loader: () => Promise<Record<T, ComponentType>>, name: T) =>
  lazy(() => loader().then((m) => ({ default: m[name] })));

const PrivacyPage = named(() => import('./landing/PrivacyPage'), 'PrivacyPage');
const TermsPage = named(() => import('./landing/TermsPage'), 'TermsPage');
const LoginPage = named(() => import('./auth/LoginPage'), 'LoginPage');
const RegisterPage = named(() => import('./auth/RegisterPage'), 'RegisterPage');
const VerifyEmailPage = named(() => import('./auth/VerifyEmailPage'), 'VerifyEmailPage');
const ForgotPasswordPage = named(() => import('./auth/ForgotPasswordPage'), 'ForgotPasswordPage');
const ResetPasswordPage = named(() => import('./auth/ResetPasswordPage'), 'ResetPasswordPage');
const ShellLayout = named(() => import('./shell/ShellLayout'), 'ShellLayout');
const MorePage = named(() => import('./shell/MorePage'), 'MorePage');
const FirstStepsPage = named(() => import('./onboarding/FirstStepsPage'), 'FirstStepsPage');
const DashboardPage = named(() => import('./dashboard/DashboardPage'), 'DashboardPage');
const FinanzasPage = named(() => import('./finanzas/FinanzasPage'), 'FinanzasPage');
const BancosTarjetasPage = named(
  () => import('./bancos-tarjetas/BancosTarjetasPage'),
  'BancosTarjetasPage',
);
const PrestamosDeudasPage = named(
  () => import('./prestamos-deudas/PrestamosDeudasPage'),
  'PrestamosDeudasPage',
);
const SuscripcionesPage = named(
  () => import('./suscripciones/SuscripcionesPage'),
  'SuscripcionesPage',
);
const MetasPage = named(() => import('./metas/MetasPage'), 'MetasPage');
const ReportesPage = named(() => import('./reportes/ReportesPage'), 'ReportesPage');
const ConfiguracionPage = named(
  () => import('./configuracion/ConfiguracionPage'),
  'ConfiguracionPage',
);

function PageFallback() {
  return (
    <div className="grid min-h-screen place-items-center bg-background" aria-busy="true">
      <span className="sr-only">Cargando…</span>
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-muted border-t-primary" />
    </div>
  );
}

function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route element={<ProtectedRoute />}>
            <Route element={<ShellLayout />}>
              <Route path="/primeros-pasos" element={<FirstStepsPage />} />
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/finanzas" element={<FinanzasPage />} />
              <Route path="/bancos-tarjetas" element={<BancosTarjetasPage />} />
              <Route path="/prestamos-deudas" element={<PrestamosDeudasPage />} />
              <Route path="/suscripciones" element={<SuscripcionesPage />} />
              <Route path="/metas" element={<MetasPage />} />
              <Route path="/reportes" element={<ReportesPage />} />
              <Route path="/configuracion" element={<ConfiguracionPage />} />
              <Route path="/mas" element={<MorePage />} />
            </Route>
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
      <CookieNotice />
    </BrowserRouter>
  );
}

export default App;
