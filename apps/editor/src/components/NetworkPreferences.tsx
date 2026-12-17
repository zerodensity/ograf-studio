import { useEffect, useState } from 'react';
import {
  networkChange,
  networkPreferences,
  playoutAddress,
  type NetworkSettings,
  type NetworkStatus,
} from '../state/networkPreferences';
import { useSharedPlayoutEditor } from '../state/sharedPlayoutEditor';

export function NetworkPreferences() {
  const [status, setStatus] = useState<NetworkStatus>();
  const [draft, setDraft] = useState<NetworkSettings>();
  const [busy, setBusy] = useState<'loading' | 'applying' | null>('loading');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (busy !== 'loading') return;
    const request = new AbortController();
    void networkPreferences(undefined, request.signal)
      .then(async (next) => {
        if (request.signal.aborted) return;
        setStatus(next);
        const playout = useSharedPlayoutEditor.getState();
        if (
          next.activeHost &&
          !playout.links &&
          !playout.checking &&
          !(await playout.refreshLinks?.())
        )
          throw new Error('Could not retrieve the active playout links. Check the Studio server.');
      })
      .catch((cause) => {
        if (!request.signal.aborted)
          setError(cause instanceof Error ? cause.message : 'Could not read network settings.');
      })
      .finally(() => {
        if (!request.signal.aborted) setBusy(null);
      });
    return () => request.abort();
  }, [busy]);

  const selection = draft ?? status?.settings;
  const change = status && selection && networkChange(status, selection);
  const edit = (next: NetworkSettings) => {
    setError('');
    setMessage('');
    setDraft(next);
  };
  const apply = async () => {
    if (busy || !selection || !change?.canApply) return;
    setError('');
    setMessage('');
    setBusy('applying');
    try {
      const next = await networkPreferences(selection);
      setStatus(next);
      setDraft(undefined);
      // Complete the link update even if the user closed Preferences during Apply.
      if (await useSharedPlayoutEditor.getState().refreshLinks?.()) {
        setMessage('Network settings applied. Links are available in Preview & Export.');
      } else {
        setError(
          'Settings saved, but playout links are unavailable. Refresh interfaces to check again.',
        );
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not apply network settings.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="network-preferences" aria-label="Network preferences">
      <h3>Shared playout</h3>
      {status && selection && change && (
        <>
          <div className="template-settings-impact">
            Active address{' '}
            <output aria-label="Active playout address">
              {status.activeHost ? playoutAddress(status.activeHost, status.port) : 'Offline'}
            </output>
            {status.notice && <p>{status.notice}</p>}
          </div>
          <label>
            Playout access
            <select
              disabled={!!busy}
              value={selection.mode}
              onChange={(event) => {
                const mode = event.currentTarget.value as NetworkSettings['mode'];
                const requireDockPairing = selection.requireDockPairing;
                if (mode === 'custom') {
                  const current = status.interfaces.find(
                    (item) => item.address === status.activeHost,
                  );
                  const address =
                    status.settings.address ??
                    current?.address ??
                    status.interfaces[0]?.address ??
                    '';
                  edit({ mode, address, requireDockPairing });
                } else {
                  edit({ mode, requireDockPairing });
                }
              }}
            >
              <option value="localhost">Localhost only</option>
              <option value="auto">Automatic LAN</option>
              <option value="custom">Custom interface</option>
            </select>
          </label>
          {selection.mode === 'custom' && (
            <label>
              Network interface
              <select
                disabled={!!busy || !status.interfaces.length}
                value={selection.address}
                onChange={(event) => edit({ ...selection, address: event.currentTarget.value })}
              >
                {change.unavailable && (
                  <option disabled value={selection.address}>
                    {selection.address
                      ? `${selection.address} (unavailable)`
                      : status.interfaces.length
                        ? 'Choose an interface'
                        : 'No interfaces available'}
                  </option>
                )}
                {status.interfaces.map(({ name, address }) => (
                  <option key={address} value={address}>
                    {name} · {address}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p>
            {change.unavailable
              ? 'Choose an available interface or another access mode before applying.'
              : selection.mode === 'localhost'
                ? 'Only this computer can open the playout links.'
                : change.host === '127.0.0.1'
                  ? 'No private LAN address detected. Playout will stay local.'
                  : `Devices that can reach ${change.host} can view the graphic. Use a trusted network.`}
          </p>
          <label className="template-settings-check">
            <input
              type="checkbox"
              disabled={!!busy}
              checked={selection.requireDockPairing}
              onChange={(event) =>
                edit({ ...selection, requireDockPairing: event.currentTarget.checked })
              }
            />
            Require pairing for local Dock
          </label>
          <p>Remote Docks and the full Controller always require pairing.</p>
          {status.activeHost && !change.unavailable && change.host !== status.activeHost && (
            <p className="template-settings-impact" role="status">
              Applying restarts shared playout at {playoutAddress(change.host, status.port)}.
              Viewers and Docks will need the new links.
            </p>
          )}
        </>
      )}
      <div className="network-preferences-actions">
        <button type="button" disabled={!!busy || !change?.canApply} onClick={() => void apply()}>
          {busy === 'applying' ? 'Applying…' : 'Apply'}
        </button>
        <button
          type="button"
          disabled={!!busy}
          onClick={() => {
            setMessage('');
            setError('');
            setBusy('loading');
          }}
        >
          Refresh interfaces
        </button>
      </div>
      {error && (
        <p role="alert" className="template-settings-error">
          {error}
        </p>
      )}
      <p role="status">{busy === 'loading' ? 'Checking network interfaces…' : message}</p>
    </section>
  );
}
