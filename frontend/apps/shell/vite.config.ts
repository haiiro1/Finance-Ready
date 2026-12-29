import { fileURLToPath, URL } from 'node:url';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Rutas públicas indexables. Las rutas privadas (/dashboard, etc.) quedan fuera a propósito.
const PUBLIC_ROUTES = ['/', '/privacy', '/terms', '/login', '/register'];
const PRIVATE_PREFIXES = [
  '/primeros-pasos',
  '/dashboard',
  '/finanzas',
  '/bancos-tarjetas',
  '/prestamos-deudas',
  '/suscripciones',
  '/reportes',
  '/configuracion',
  '/mas',
  '/verify-email',
  '/reset-password',
  '/forgot-password',
];

/**
 * Inyecta la URL pública del sitio en index.html (canonical, Open Graph) y genera
 * robots.txt y sitemap.xml en el build a partir de VITE_SITE_URL.
 */
function siteMeta(siteUrl: string): Plugin {
  const robots = [
    'User-agent: *',
    'Allow: /',
    ...PRIVATE_PREFIXES.map((p) => `Disallow: ${p}`),
    '',
    `Sitemap: ${siteUrl}/sitemap.xml`,
    '',
  ].join('\n');
  const sitemap = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...PUBLIC_ROUTES.map((r) => `  <url><loc>${siteUrl}${r === '/' ? '/' : r}</loc></url>`),
    '</urlset>',
    '',
  ].join('\n');

  return {
    name: 'finance-ready-site-meta',
    transformIndexHtml: (html) => html.replaceAll('__SITE_URL__', siteUrl),
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === '/robots.txt' || req.url === '/sitemap.xml') {
          const isRobots = req.url === '/robots.txt';
          res.setHeader('Content-Type', isRobots ? 'text/plain' : 'application/xml');
          res.end(isRobots ? robots : sitemap);
          return;
        }
        next();
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robots });
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const siteUrl = (env.VITE_SITE_URL || 'http://localhost:5173').replace(/\/+$/, '');

  return {
    resolve: {
      alias: {
        '#': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    plugins: [react(), tailwindcss(), siteMeta(siteUrl)],
    // Unit tests run in Node; component tests opt into jsdom with a per-file comment.
    test: { include: ['src/**/*.test.{ts,tsx}'] },
  };
});
