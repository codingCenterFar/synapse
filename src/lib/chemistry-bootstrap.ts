import browserProcess from 'process/browser';

/**
 * Ketcher's util/assert dependencies expect Node's process API. Install the
 * maintained browser implementation before evaluating those dependencies,
 * both in Vite development and in the production bundle.
 */
export async function loadChemicalEditor() {
  // fbjs / Draft.js (Ketcher's text tool) resolve setImmediate via `global`.
  if (!('global' in globalThis)) {
    Object.defineProperty(globalThis, 'global', {
      value: globalThis,
      configurable: true,
      writable: true,
    });
  }
  if (!('process' in globalThis)) {
    Object.defineProperty(globalThis, 'process', {
      value: browserProcess,
      configurable: true,
      writable: true,
    });
  }
  return import('../components/ChemicalEditor');
}
