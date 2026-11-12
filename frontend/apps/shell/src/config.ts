export const appConfig = {
  apiUrl: import.meta.env.VITE_API_URL ?? 'http://localhost:8000/api/v1',
  csrfCookieName: import.meta.env.VITE_CSRF_COOKIE_NAME ?? 'finance_ready_csrf',
};
