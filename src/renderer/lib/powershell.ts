import type { DetectedShell } from '../../shared/types';

/** The key of PowerShell terminals among the agents' ids and the `custom:` rows that fill a SpaleSpace. */
export const POWERSHELL_BUCKET = 'shell:powershell';

export const isPowerShell = (shell: string | null | undefined): boolean =>
  /(?:^|[\\/])(?:powershell|pwsh)(?:\.exe)?$/i.test((shell ?? '').trim().replace(/^"|"$/g, ''));

/** The PowerShell to open: the one set as the default shell, else the newest on this computer. */
export function pickPowerShell(shells: readonly DetectedShell[]): DetectedShell | undefined {
  const found = shells.filter((s) => s.kind === 'powershell' || s.kind === 'pwsh');
  return found.find((s) => s.isDefault) ?? found.find((s) => s.kind === 'pwsh') ?? found[0];
}
