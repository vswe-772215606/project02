/**
 * Getting `autoUpdater` out of electron-updater, which is harder than it looks.
 *
 * electron-updater is CommonJS and publishes `autoUpdater` through a lazy
 * getter (`Object.defineProperty(exports, 'autoUpdater', { get: () => ... })`
 * in out/main.js). The main bundle keeps a native `import('electron-updater')`,
 * and when Node imports CommonJS it finds named exports by scanning the source
 * statically (cjs-module-lexer). That scan cannot see a getter whose body calls
 * a function, so the namespace has no `autoUpdater` and
 * `const { autoUpdater } = await import('electron-updater')` is `undefined`.
 *
 * That is the till's `[updater] init failed: TypeError: Cannot set properties
 * of undefined (setting 'logger')`, logged on every start from v0.1.4 onwards:
 * the updater never ran once, so the till never received a fix.
 *
 * The CommonJS `exports` object is always on `default`, getter and all, so we
 * read it from there when the named export is missing.
 */

type UpdaterModule<T> = {
  autoUpdater?: T;
  default?: { autoUpdater?: T } | null;
};

/** The updater instance, or null if neither shape of the module carries one. */
export function pickAutoUpdater<T>(mod: UpdaterModule<T>): T | null {
  return mod.autoUpdater ?? mod.default?.autoUpdater ?? null;
}
