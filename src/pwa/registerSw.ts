export interface SwController {
  applyUpdate: () => Promise<void>;
}

/**
 * Registers AuriTolk's zero-dependency offline Service Worker (`/sw.js`).
 * Detects silent background updates when connected and exposes `applyUpdate()`
 * so the user can reload in 1 tap without touching cached OPFS models or IndexedDB vault.
 */
export function registerAuriTolkSw(onUpdateReady: () => void): SwController {
  let waitingWorker: ServiceWorker | null = null;

  if (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    import.meta.env.PROD
  ) {
    window.addEventListener('load', () => {
      void navigator.serviceWorker
        .register('./sw.js', { scope: './' })
        .then((registration) => {
          if (registration.waiting) {
            waitingWorker = registration.waiting;
            onUpdateReady();
          }
          registration.addEventListener('updatefound', () => {
            const installing = registration.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                waitingWorker = installing;
                onUpdateReady();
              }
            });
          });
        })
        .catch(() => undefined);

      navigator.serviceWorker.addEventListener('controllerchange', () => {
        window.location.reload();
      });
    });
  }

  return {
    applyUpdate: async () => {
      if (waitingWorker) {
        waitingWorker.postMessage({ type: 'SKIP_WAITING' });
      } else if (typeof window !== 'undefined') {
        window.location.reload();
      }
    },
  };
}
