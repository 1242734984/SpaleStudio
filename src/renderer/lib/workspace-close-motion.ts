import { workspaceLeaves, workspaceLeft } from '../stores/closing-workspaces-store';

const closing = new Set<string>();
export function motionIsReduced(): boolean {
  return document.documentElement.hasAttribute('data-low-cpu')
    || (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
}

/**
 * Closes a workspace: its row fades and is gone, the rows under it move up, and only then is `close` run. Ending the
 * programs takes as long as it takes; the row is not seen again unless `close` left the workspace open.
 */
export async function animateWorkspaceClose(key: string, close: () => Promise<void>, workspace?: { entryKey: string | null; name: string }): Promise<void> {
  if (closing.has(key)) return;
  closing.add(key);
  const row = Array.from(document.querySelectorAll<HTMLElement>('[data-sidebar-workspace]'))
    .find(el => el.dataset.sidebarWorkspace === key);
  const sidebar = row?.closest('.sidebar');
  let fade: Animation | undefined;
  let observer: MutationObserver | undefined;
  let deadline: number | undefined;
  let succeeded = false;
  const settle = () => {
    observer?.disconnect();
    observer = undefined;
    window.clearTimeout(deadline);
    if (row?.isConnected) row.inert = false;
    fade?.cancel();
  };
  try {
    if (row && sidebar && !motionIsReduced() && typeof row.animate === 'function') {
      row.inert = true;
      fade = row.animate([
        { opacity: 1, transform: 'translateX(0)' },
        { opacity: 0, transform: 'translateX(-4px)' },
      ], { duration: 120, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
      await fade.finished.catch(() => {});
      const positions = new Map(Array.from(sidebar.querySelectorAll<HTMLElement>('.sb-entry, .sb-chats, .sb-chats-rail'))
        .filter(el => el !== row).map(el => [el, el.getBoundingClientRect().top]));
      observer = new MutationObserver(() => {
        if (row.isConnected) return;
        settle();
        if (motionIsReduced()) return;
        const moves = Array.from(positions).filter(([el]) => el.isConnected)
          .map(([el, top]) => ({ el, dy: top - el.getBoundingClientRect().top }));
        for (const { el, dy } of moves) if (Math.abs(dy) > .5) {
          el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }],
            { duration: 180, easing: 'cubic-bezier(.2,.8,.2,1)' });
        }
      });
      observer.observe(sidebar, { childList: true, subtree: true });
    }
    if (workspace?.entryKey) workspaceLeaves(workspace.entryKey, workspace.name);
    await close();
    succeeded = true;
  } finally {
    if (workspace?.entryKey) workspaceLeft(workspace.entryKey);
    closing.delete(key);
    // Closed, and its row still to be taken away by the next drawing of the sidebar: it stays faded until then.
    if (succeeded && observer) deadline = window.setTimeout(settle, 1000);
    else settle();
  }
}
