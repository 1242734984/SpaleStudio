import type { AgentCli } from '../../shared/agent-clis';
import { npmCliPackage } from './npm-agent-install';

const NPM_FOLDER = /[\\/](?:npm|node_modules)[\\/]/i;

export function updatesItself(cli: Pick<AgentCli, 'installCmd' | 'updateCmd'>, path: string | undefined): boolean {
  return !!cli.updateCmd && !!path && !(npmCliPackage(cli) && NPM_FOLDER.test(path));
}

export function ownUpdateScript(cli: Pick<AgentCli, 'name' | 'updateCmd'>, path: string, token: string): string {
  if (!cli.updateCmd || !/^[a-z][a-z-]*$/.test(cli.updateCmd) || !/^[a-zA-Z0-9-]+$/.test(token) || /[\r\n]/.test(path)) throw new Error('Invalid update request');
  const file = path.replaceAll("'", "''");
  const label = cli.name.replaceAll("'", "''").replace(/[\r\n]/g, ' ');
  return String.raw`
$ErrorActionPreference = 'Continue'
try {
  Write-Output 'Downloading the newest ${label}'
  & '${file}' ${cli.updateCmd}
  if ($LASTEXITCODE -ne 0) { throw '${label} could not update itself. See the output above.' }
  $version = & '${file}' --version
  if ($LASTEXITCODE -ne 0) { throw 'The updated ${label} could not report its version.' }
  Write-Output ('${label} ' + ($version -join ' ') + ' is ready')
  Write-Output '[SpaleStudio:install:${token}:done]'
} catch {
  Write-Output ('${label} update failed: ' + $_.Exception.Message)
  Write-Output '[SpaleStudio:install:${token}:failed]'
  exit 1
}
`.trim();
}

export function ownUpdateCommand(cli: Pick<AgentCli, 'name' | 'updateCmd'>, path: string, token: string): string {
  const script = ownUpdateScript(cli, path, token);
  const utf16 = Array.from(script, c => String.fromCharCode(c.charCodeAt(0) & 255, c.charCodeAt(0) >>> 8)).join('');
  return 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ' + btoa(utf16);
}
