import type { Terminal } from '@xterm/xterm';
import { WebglAddon } from '@xterm/addon-webgl';

export interface TerminalWebgl { dispose: () => void }

export function attachTerminalWebgl(term: Terminal, onLost: () => void): TerminalWebgl {
  const screen = term.element?.querySelector('.xterm-screen');
  const before = new Set(screen ? Array.from(screen.querySelectorAll('canvas')) : []);
  const addon = new WebglAddon();
  try { term.loadAddon(addon); } catch (error) { try { addon.dispose(); } catch { } throw error; }
  const canvas = screen ? Array.from(screen.querySelectorAll('canvas')).find(item => !before.has(item) && !item.className.includes('-layer')) : undefined;
  let done = false;
  const release = () => {
    if (done) return;
    done = true;
    canvas?.removeEventListener('webglcontextlost', lost);
    loss.dispose();
    try { addon.dispose(); } finally {
      const gl = canvas?.getContext('webgl2');
      if (gl && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  };
  const lost = () => {
    if (done) return;
    release();
    onLost();
  };
  canvas?.addEventListener('webglcontextlost', lost);
  const loss = addon.onContextLoss(lost);
  return { dispose: release };
}
