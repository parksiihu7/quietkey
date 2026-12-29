import { defineConfig, type Plugin } from 'vite';
import { PRODUCTION_CSP, DEVELOPMENT_CSP, BENCH_CSP } from './src/core/csp.ts';

/**
 * Injects the Content Security Policy as a <meta http-equiv> tag at build time.
 * The policy is the enforcement half of QuietKey's bypass check: routed RPC hosts
 * are deliberately absent from connect-src, so any direct (clearnet) request to
 * them is refused by the browser itself.
 */
function cspPlugin(): Plugin {
  return {
    name: 'quietkey-csp',
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        const isBench = ctx.filename?.endsWith('bench.html') ?? false;
        const isDev = ctx.server !== undefined;
        const policy = isBench ? BENCH_CSP : isDev ? DEVELOPMENT_CSP : PRODUCTION_CSP;
        const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}">`;
        return html.replace('<!--CSP-->', meta);
      },
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [cspPlugin()],
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 25000,
    rollupOptions: {
      input: {
        main: 'index.html',
        bench: 'bench.html',
      },
    },
  },
  optimizeDeps: {
    exclude: ['@nymproject/mix-fetch', '@nymproject/mix-tunnel'],
  },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
});
