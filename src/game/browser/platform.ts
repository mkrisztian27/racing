/** The browser features the app needs, each wrapped so that its absence or refusal is harmless. */
import type { StorageLike } from '../settings';

/** localStorage, or null where reading it throws (storage switched off, some private modes). */
export function browserStorage(): StorageLike | null {
  try {
    const storage = window.localStorage;
    storage.getItem('nebula-dash.probe');
    return storage;
  } catch {
    return null;
  }
}

/** The native share sheet, or undefined where the browser has none (most desktops). */
export function browserShare(): ((data: { title: string; text: string; url: string }) => Promise<void>) | undefined {
  if (typeof navigator.share !== 'function') return undefined;
  return (data) => navigator.share(data);
}

/** The old way to copy, for pages without clipboard permission. Must run inside a user gesture. */
function copyWithSelection(text: string): boolean {
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;left:-999px;top:0;opacity:0;';
  document.body.appendChild(field);
  try {
    field.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
  }
}

export async function copyText(text: string): Promise<void> {
  try {
    if (!navigator.clipboard) throw new Error('no clipboard');
    await navigator.clipboard.writeText(text);
  } catch (error) {
    if (!copyWithSelection(text)) throw error;
  }
}

/**
 * Keeps the screen awake while wanted. The lock is lost whenever the page is hidden, so it is
 * asked for again when the page comes back; a refusal (battery saver, old browser) is ignored.
 */
export function createWakeLock(): (on: boolean) => void {
  let wanted = false;
  let sentinel: WakeLockSentinel | null = null;
  let asking = false;

  const acquire = (): void => {
    if (!wanted || sentinel || asking || document.hidden || !('wakeLock' in navigator)) return;
    asking = true;
    navigator.wakeLock.request('screen').then(
      (lock) => {
        asking = false;
        sentinel = lock;
        lock.addEventListener('release', () => {
          if (sentinel === lock) sentinel = null;
        });
        if (!wanted) release();
      },
      () => {
        asking = false;
      },
    );
  };
  const release = (): void => {
    const lock = sentinel;
    sentinel = null;
    lock?.release().catch(() => {});
  };

  document.addEventListener('visibilitychange', acquire);
  return (on) => {
    wanted = on;
    if (on) acquire();
    else release();
  };
}

/** Browser and screen facts for the diagnostics block. */
export function deviceInfo(): string[] {
  const dpr = window.devicePixelRatio || 1;
  return [
    `browser: ${navigator.userAgent}`,
    `window: ${window.innerWidth}x${window.innerHeight} at ${dpr}x, screen ${screen.width}x${screen.height}`,
    `page: ${document.hidden ? 'hidden' : 'visible'}, ${navigator.onLine ? 'online' : 'offline'}`,
  ];
}
