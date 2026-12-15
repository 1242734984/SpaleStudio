import React, { useState } from 'react';
import { askSshAccount, setSshComputerUser } from '../../stores/ssh-computers-store';
import { parseDestination, type SshComputer } from '../../lib/ssh-computers';

/**
 * Asks for the account of a computer that was saved without one. The name is tried there before it is kept; a
 * name that was turned away is kept only when it is sent a second time.
 */
export const SshAccountAsk: React.FC<{ computer: SshComputer }> = ({ computer }) => {
  const [user, setUser] = useState('');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState('');
  const [error, setError] = useState('');
  if (computer.user) return null;
  const name = user.trim();
  const save = async () => {
    if (busy) return;
    const destination = name ? parseDestination(`${name}@${computer.host.includes(':') ? `[${computer.host}]` : computer.host}`) : null;
    if (!destination) { setError('Write the account name as you type it when you sign in there.'); return; }
    setError('');
    if (refused !== name) {
      setBusy(true);
      const told = await askSshAccount({ ...destination, port: computer.port }, computer.id);
      setBusy(false);
      if (told?.state === 'refused') { setRefused(name); return; }
    }
    await setSshComputerUser(computer.id, name);
  };
  return (
    <form className="ssh-ask" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => e.stopPropagation()}>
      <label>
        <span>Your account on {computer.name}</span>
        <input value={user} maxLength={64} spellCheck={false} autoCorrect="off" autoCapitalize="off" disabled={busy}
          aria-invalid={!!error || (!!refused && refused === name) || undefined}
          onChange={(e) => { setUser(e.target.value); setError(''); }} />
      </label>
      <button type="submit" className="stg-btn" disabled={busy}>{busy ? 'Checking' : refused && refused === name ? 'Save anyway' : 'Save'}</button>
      {error ? <p className="is-bad" role="alert">{error}</p>
        : refused && refused === name ? <p className="is-bad" role="alert">{computer.name} did not let {refused} in with this computer’s key. Check the name, or save it anyway.</p>
        : <p>Without it, ssh signs in with your account name on this computer.</p>}
    </form>
  );
};
