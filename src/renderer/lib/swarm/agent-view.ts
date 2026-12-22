import { useSwarmStore } from '../../stores/swarm-store';
import { useTerminalStore } from '../../stores/terminal-store';
import type { SwarmAgentView } from './types';

const MEMORY_KEY = 'spalestudio:swarm-agent-view';

export function rememberedSwarmAgentView(): SwarmAgentView {
  try { return localStorage.getItem(MEMORY_KEY) === 'chat' ? 'chat' : 'terminal'; } catch { return 'terminal'; }
}

export function rememberSwarmAgentView(view: SwarmAgentView): void {
  try { localStorage.setItem(MEMORY_KEY, view); } catch { }
}

export function setSwarmAgentView(workspaceId: string, view: SwarmAgentView): void {
  const swarm = useSwarmStore.getState().swarms[workspaceId];
  if (!swarm) return;
  rememberSwarmAgentView(view);
  if ((swarm.agentView ?? 'terminal') !== view) useSwarmStore.getState().patchSwarm(workspaceId, { agentView: view });
  for (const agent of swarm.agents) if (agent.sessionId) useTerminalStore.getState().setGuiMode(agent.sessionId, view === 'chat');
}

const shown = new Map<string, string>();

function openNewAgentsAsChosen(): void {
  const { swarms } = useSwarmStore.getState();
  for (const swarm of Object.values(swarms)) {
    for (const agent of swarm.agents) {
      if (!agent.sessionId || shown.get(agent.id) === agent.sessionId) continue;
      if (!useTerminalStore.getState().sessions.some(session => session.id === agent.sessionId)) continue;
      shown.set(agent.id, agent.sessionId);
      if (swarm.agentView === 'chat') useTerminalStore.getState().setGuiMode(agent.sessionId, true);
    }
  }
}

let watching: (() => void) | null = null;
export function watchSwarmAgentViews(): () => void {
  if (watching) return watching;
  const offs = [
    useSwarmStore.subscribe((state, before) => { if (state.swarms !== before.swarms) openNewAgentsAsChosen(); }),
    useTerminalStore.subscribe((state, before) => { if (state.sessions.length !== before.sessions.length) openNewAgentsAsChosen(); }),
  ];
  openNewAgentsAsChosen();
  watching = () => { for (const off of offs) off(); watching = null; };
  return watching;
}
