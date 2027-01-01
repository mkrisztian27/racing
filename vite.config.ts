import { defineConfig } from 'vitest/config';

/**
 * Absolute path of a folder next to this file. Stands in for Node's `fileURLToPath`: Node's typings are not
 * installed, which keeps Node-only globals out of the type-checking of the browser code.
 */
function here(folder: string): string {
  const { pathname } = new URL(folder, import.meta.url);
  return decodeURIComponent(pathname).replace(/^\/(?=[A-Za-z]:\/)/, ''); // "/C:/…" is "C:/…" on Windows
}

export default defineConfig({
  // Relative URLs everywhere: the site is served under /racing/ on GitHub Pages and must work from any path.
  base: './',
  resolve: {
    alias: { '@': here('./src') },
  },
  build: {
    target: 'es2020',
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    // Some tests simulate ten minutes of racing; build machines are slow and share their cores.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
