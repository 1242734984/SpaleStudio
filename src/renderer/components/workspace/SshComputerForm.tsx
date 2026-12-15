import React, { useEffect, useState } from 'react';
import { askSshAccount, saveSshComputer } from '../../stores/ssh-computers-store';
import { useSettingsStore } from '../../stores/settings-store';
import { computerAddress, parseDestination, type SshComputer } from '../../lib/ssh-computers';

export const SshComputerForm: React.FC<{
  onSaved: (computer: SshComputer) => void;
  onCancel?: () => void;
  initial?: { name: string; address: string };
}> = ({ onSaved, onCancel, initial }) => {
  const [address, setAddress] = useState(initial?.address ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<{ address: string; tried: string; typed: boolean } | null>(null);
  const [tried, setTried] = useState(false);
  const [lockedKey, setLockedKey] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const file = useSettingsStore.getState().settings.sshKeyFile ?? '';
    void window.spalestudio.sshKeyPassphraseNeeded?.(file)
      .then((key) => { if (live && key?.protected && !key.unlocked) setLockedKey(key.name ?? 'your key'); })
      .catch(() => { });
    return () => { live = false; };
  }, []);

  const missing = {
    address: !address.trim(),
    name: !name.trim(),
    password: !!lockedKey && !password,
  };
  // Said once about an address; sent again unchanged, it is saved as it stands.
  const turnedAway = refused?.address === address.trim() ? refused : null;
  const save = async () => {
    if (saving) return;
    setTried(true);
    if (missing.address || missing.name || missing.password) return;
    setSaving(true);
    setError('');
    let wanted = address;
    const typed = parseDestination(address);
    if (typed && turnedAway?.address !== address.trim()) {
      const told = await askSshAccount(typed);
      if (told) {
        wanted = computerAddress({ ...typed, host: told.host, user: told.user || typed.user });
        if (told.state === 'refused' && !password) {
          setSaving(false);
          setAddress(wanted);
          setRefused({ address: wanted, tried: told.tried, typed: !!(told.user || typed.user) });
          return;
        }
      }
    }
    const result = await saveSshComputer({ name, address: wanted, password });
    setSaving(false);
    if ('error' in result) { setError(result.error); return; }
    onSaved(result.computer);
  };

  return (
    <form
      className="stg-ssh-form"
      noValidate
      onSubmit={(e) => { e.preventDefault(); void save(); }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' && onCancel) { e.preventDefault(); onCancel(); }
      }}
    >
      <label className="stg-ssh-field">
        <span>Address <em className="req-mark" aria-hidden="true">*</em></span>
        <input
          className="stg-ssh-input is-mono" value={address} autoFocus required
          placeholder="me@192.168.1.20" spellCheck={false} autoCorrect="off" autoCapitalize="off"
          aria-invalid={(tried && missing.address) || undefined}
          onChange={(e) => { setAddress(e.target.value); setError(''); }}
        />
      </label>
      {tried && missing.address && <p className="stg-ssh-error" role="alert">Write the address you type after ssh before saving.</p>}
      {turnedAway && (
        <p className="stg-ssh-error" role="alert">
          {turnedAway.typed
            ? <>That computer did not let <b>{turnedAway.tried}</b> in with this computer’s key. Check the name, or save it anyway.</>
            : <>That computer did not let <b>{turnedAway.tried}</b> in, your account name on this computer. Write your account there first, like <code>name@{turnedAway.address}</code>.</>}
        </p>
      )}
      {!turnedAway && !!address.trim() && !address.includes('@') && (
        <p className="stg-note">
          No account name: ssh signs in as your account on this computer. If the account there has
          another name, write it first, like <code>name@{address.trim()}</code>.
        </p>
      )}
      <label className="stg-ssh-field">
        <span>Name <em className="req-mark" aria-hidden="true">*</em></span>
        <input
          className="stg-ssh-input" value={name} placeholder="office-pc" spellCheck={false} maxLength={40} required
          aria-invalid={(tried && missing.name) || undefined}
          onChange={(e) => { setName(e.target.value); setError(''); }}
        />
      </label>
      {tried && missing.name && <p className="stg-ssh-error" role="alert">Give this computer a name before saving.</p>}
      <label className="stg-ssh-field">
        <span>
          {lockedKey ? 'Key passphrase' : 'Password or key passphrase'}
          {lockedKey && <em className="req-mark" aria-hidden="true">*</em>}
        </span>
        <input
          className="stg-ssh-input" type="password" value={password}
          placeholder={lockedKey ? `The passphrase of ${lockedKey}` : 'Only if ssh asks for one'}
          autoComplete="new-password" maxLength={1024} required={!!lockedKey}
          aria-invalid={(tried && missing.password) || undefined}
          onChange={(e) => { setPassword(e.target.value); setError(''); }}
        />
      </label>
      {tried && missing.password && (
        <p className="stg-ssh-error" role="alert">
          {lockedKey} is protected with a passphrase. Type it before saving, so SpaleStudio can answer ssh for you.
        </p>
      )}
      <p className="stg-note">
        Write the address as you type it after ssh. The password or passphrase is kept encrypted
        on this computer and typed only when ssh asks for it, once per connection.
      </p>
      <p className="stg-note">
        Opens a real terminal there, as if you sat at it. That Windows computer needs SpaleStudio, signed in.
      </p>
      {error && <p className="stg-ssh-error" role="alert">{error}</p>}
      <div className="stg-ssh-form-ft">
        <button type="submit" className="stg-btn is-primary" disabled={saving}>
          {saving ? 'Checking' : turnedAway ? 'Save anyway' : 'Save computer'}
        </button>
        {onCancel && <button type="button" className="stg-btn is-ghost" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
};
