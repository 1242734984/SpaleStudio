import type { BrowserPlaces } from '../../shared/types';

// What is behind the id of a browser: which browser it is, which computer it is on and the page in front in it. The
// native side knows it (src-tauri/src/browser_places.rs): at once for the browsers here and those seen before, and
// after asking the other computers for the rest.

export { browserDevice, browserWords } from '../../shared/browser-answer';

/** Told twice: at once with what is known already, and once the other computers have answered. */
export async function findBrowserPlaces(tell: (places: BrowserPlaces, whole: boolean) => void): Promise<void> {
  const ask = window.spalestudio.browserPlaces;
  if (!ask) { tell({ browsers: [], silent: [] }, true); return; }
  const known = await ask(false).catch(() => null);
  if (known) tell(known, false);
  tell(await ask(true).catch(() => known ?? { browsers: [], silent: [] }), true);
}
