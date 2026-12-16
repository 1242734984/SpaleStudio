import type { AgentPrompt } from '../../shared/agent-prompt';
export const promptFingerprint = (prompt: AgentPrompt): string => JSON.stringify([
  prompt.kind, prompt.question, prompt.detail ?? '', prompt.options.map(o => [o.label, o.keys, o.description ?? '']),
]);
interface Witness { id: string; pid: number | undefined; provider: string | undefined; fingerprint: string; settled: boolean }
export class PermissionWitnesses {
  private current = new Map<string, Witness>();
  private sequence = 0;
  output(sessionId: string): void { const v = this.current.get(sessionId); if (v) v.settled = false; }
  observe(sessionId: string, pid: number | undefined, provider: string | undefined, prompt: AgentPrompt): string {
    const fingerprint = promptFingerprint(prompt);
    const before = this.current.get(sessionId);
    if (before && before.pid === pid && before.provider === provider && before.fingerprint === fingerprint) {
      before.settled = true; return before.id;
    }
    const id = `permission-${++this.sequence}`;
    this.current.set(sessionId, { id, pid, provider, fingerprint, settled: true }); return id;
  }
  matches(sessionId: string, id: string | undefined, pid: number | undefined, provider: string | undefined, prompt: AgentPrompt): boolean {
    const v = this.current.get(sessionId);
    return !!v?.settled && v.id === id && v.pid === pid && v.provider === provider && v.fingerprint === promptFingerprint(prompt);
  }
  forget(sessionId: string): void { this.current.delete(sessionId); }
  clear(): void { this.current.clear(); }
}
export const permissionWitnesses = new PermissionWitnesses();
