import type { BrowserPlaces } from '../../shared/types';
import { webCall } from '../store';

// Stands in for src/renderer/lib/browser-places.ts in the web page's build (see WEB_STAND_INS in
// vite.renderer.config.ts). The app asks its own native side which browser an answer is for; the page asks the
// computer it is linked to, with the same read-only call over the protocol (`bridge.browserPlaces`).

export { browserDevice, browserWords } from '../../shared/browser-answer';

export async function findBrowserPlaces(tell: (places: BrowserPlaces, whole: boolean) => void): Promise<void> {
  const ask = (others: boolean) => webCall<BrowserPlaces>('bridge.browserPlaces', { args: [others] });
  const known = await ask(false).catch(() => null);
  if (known) tell(known, false);
  tell(await ask(true).catch(() => known ?? { browsers: [], silent: [] }), true);
}
