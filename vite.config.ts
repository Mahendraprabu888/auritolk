import { createHash } from 'node:crypto';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Generates a minimal, zero-dependency, auditable Offline PWA Service Worker (`dist/sw.js`)
 * with exact hashed asset precaching and automatic outdated-cache cleanup.
 */
function auritolkOfflineSwPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'auritolk-offline-sw',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      const assetsDir = join(outDir, 'assets');
      let assetUrls: string[] = [];
      try {
        assetUrls = readdirSync(assetsDir)
          .filter((name) => !name.endsWith('.map'))
          .sort()
          .map((name) => `./assets/${name}`);
      } catch {
        assetUrls = [];
      }

      const precacheUrls = [
        './',
        './index.html',
        './manifest.webmanifest',
        './icon.svg',
        './maskable-icon.svg',
        ...assetUrls,
      ];

      const versionHash = createHash('sha256')
        .update(precacheUrls.join('|'))
        .digest('hex')
        .slice(0, 10);
      const cacheName = `auritolk-shell-${versionHash}`;

      const swSource = `// AuriTolk Offline PWA Service Worker (generated at build time)
const CACHE_NAME = ${JSON.stringify(cacheName)};
const PRECACHE_URLS = ${JSON.stringify(precacheUrls, null, 2)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('auritolk-shell-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  if (event.request.mode === 'navigate') {
    event.respondWith(
      caches.match('./index.html').then((cached) => cached || fetch(event.request))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then(
      (cached) =>
        cached ||
        fetch(event.request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
    )
  );
});
`;

      writeFileSync(join(outDir, 'sw.js'), swSource, 'utf8');
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH || './',
  plugins: [react(), auritolkOfflineSwPlugin()],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  server: {
    port: 1420,
    strictPort: true,
  },
});
