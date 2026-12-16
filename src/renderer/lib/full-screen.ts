import { useToastStore } from '../stores/toast-store';

/** F11. Full screen hides the taskbar, which looks like a fault to somebody who did not mean to press it, so the way
 *  back is said once each time it starts. */
export async function toggleFullScreen(): Promise<void> {
  const full = await window.spalestudio.toggleFullscreen?.().catch(() => false);
  if (full) useToastStore.getState().addToast('info', 'Full screen. Press F11 to see the taskbar again.');
}
