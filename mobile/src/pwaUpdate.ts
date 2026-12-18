import { Platform } from 'react-native';

/**
 * Forces a clean PWA update on iOS Safari & Chrome without clearing login tokens in localStorage.
 * Unregisters old Service Workers, clears CacheStorage, and reloads fresh assets from the server.
 */
export async function forceUpdatePwa(): Promise<void> {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;

  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister().catch(() => {})));
    }
  } catch {}

  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k).catch(() => {})));
    }
  } catch {}

  try {
    const url = new URL(window.location.href);
    url.searchParams.set('_v', String(Date.now()));
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}

/**
 * Checks for a newer Service Worker in the background without interrupting the user.
 */
export async function checkForPwaUpdate(): Promise<boolean> {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return false;
  }
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    let hasWaiting = false;
    for (const reg of regs) {
      await reg.update().catch(() => {});
      if (reg.waiting || reg.installing) hasWaiting = true;
    }
    return hasWaiting;
  } catch {
    return false;
  }
}

/**
 * Subscribes to Service Worker update events and foreground visibility checks.
 */
export function subscribePwaUpdateAvailable(onUpdateAvailable: () => void): () => void {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return () => {};
  }

  let active = true;
  const hadControllerAtBoot = Boolean(navigator.serviceWorker.controller);
  const cleanups: Array<() => void> = [];

  const attachReg = (reg: ServiceWorkerRegistration) => {
    if (reg.waiting && hadControllerAtBoot && active) {
      onUpdateAvailable();
    }
    const handleFound = () => {
      const worker = reg.installing;
      if (!worker) return;
      const handleState = () => {
        if (worker.state === 'installed' && hadControllerAtBoot && navigator.serviceWorker.controller && active) {
          onUpdateAvailable();
        }
      };
      worker.addEventListener('statechange', handleState);
      cleanups.push(() => worker.removeEventListener('statechange', handleState));
    };
    reg.addEventListener('updatefound', handleFound);
    cleanups.push(() => reg.removeEventListener('updatefound', handleFound));
  };

  navigator.serviceWorker
    .getRegistrations()
    .then((regs) => {
      if (!active) return;
      regs.forEach(attachReg);
    })
    .catch(() => {});

  const onControllerChange = () => {
    if (hadControllerAtBoot && active) onUpdateAvailable();
  };
  navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
  cleanups.push(() => navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange));

  const onVisibility = () => {
    if (typeof document !== 'undefined' && !document.hidden) {
      void checkForPwaUpdate().then((found) => {
        if (found && active) onUpdateAvailable();
      });
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
    cleanups.push(() => document.removeEventListener('visibilitychange', onVisibility));
  }

  // Strip temporary ?_v= cache-buster param cleanly from the address bar after reload
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('_v')) {
      url.searchParams.delete('_v');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }
  } catch {}

  return () => {
    active = false;
    cleanups.forEach((fn) => fn());
  };
}
