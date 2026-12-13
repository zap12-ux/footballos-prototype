import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { configure } from '@testing-library/dom';

// The default 1 s wait for an element is too tight when the whole suite runs in parallel on a busy machine; tests
// that only wait for a render stayed correct but failed at random. A longer ceiling costs nothing when the element
// appears quickly and does not hide a missing element, which still fails when the ceiling is reached.
configure({ asyncUtilTimeout: 4000 });

/**
 * Node 22+ ships an experimental global `localStorage` that shadows jsdom's and
 * throws "getItem is not a function" unless a storage file is configured. Install
 * a plain in-memory Storage so the tests exercise the same code path a browser does.
 */
class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
}

function broken(candidate: unknown): boolean {
  try {
    return !candidate || typeof (candidate as Storage).getItem !== 'function';
  } catch {
    return true;
  }
}

function install(target: object) {
  let current: unknown;
  try {
    current = (target as { localStorage?: unknown }).localStorage;
  } catch {
    current = undefined;
  }
  if (broken(current)) {
    Object.defineProperty(target, 'localStorage', {
      value: new MemoryStorage(),
      configurable: true,
      writable: true,
    });
  }
}

install(globalThis);
if (typeof window !== 'undefined' && window !== (globalThis as unknown as Window)) {
  install(window);
}

// jsdom does not implement scrolling; the app calls it on screen changes.
Object.defineProperty(window, 'scrollTo', { value: () => undefined, configurable: true, writable: true });

// jsdom does not implement canvas and logs "Not implemented: HTMLCanvasElement.prototype.getContext" on every call,
// which is slow under load. Answer "no 2d context" like a browser without canvas support.
Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => null, configurable: true, writable: true });

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  // The app writes #/demo or #/research to the URL; start every test from the landing route.
  window.history.replaceState(null, '', window.location.pathname);
});
