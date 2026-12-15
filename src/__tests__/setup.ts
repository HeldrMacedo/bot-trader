import '@testing-library/jest-dom/vitest';

// Node 25+ tem `localStorage` global próprio, indefinido sem `--localstorage-file`, e ele encobre o
// do jsdom (no ambiente jsdom do vitest, window === globalThis). Aponta o global para o storage do
// jsdom, que o vitest expõe em `globalThis.jsdom`.
const jsdomWindow = (globalThis as { jsdom?: { window: Window } }).jsdom?.window;
if (jsdomWindow && !globalThis.localStorage) {
  Object.defineProperty(globalThis, 'localStorage', { value: jsdomWindow.localStorage, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'sessionStorage', { value: jsdomWindow.sessionStorage, configurable: true, writable: true });
}
