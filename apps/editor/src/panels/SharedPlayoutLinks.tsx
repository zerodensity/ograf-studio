import qrcode from 'qrcode-generator';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useEditorWindow } from '../layout/EditorWindow';
import { useSharedPlayoutEditor } from '../state/sharedPlayoutEditor';
import type { SharedPlayoutLinks as PlayoutLinks } from '../state/sharedPlayoutPublish';
import {
  createSharedPlayoutPairingCode,
  type SharedPlayoutPairingCode,
} from '../state/sharedPlayoutPairing';

function PlayoutQr({ label, url }: { label: string; url: string }) {
  const src = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(url, 'Byte');
    qr.make();
    return qr.createDataURL(4);
  }, [url]);

  return (
    <figure className="preview-playout-qr">
      <img key={url} src={src} alt={`${label} QR code`} />
      <figcaption>Scan for {label}</figcaption>
    </figure>
  );
}

type Destination = 'Output' | 'Controller';

function PlayoutDestinations({
  links,
  selected,
  onCopy,
  onSelect: select,
}: {
  links: PlayoutLinks;
  selected: Destination;
  onCopy: (label: string, url: string) => void;
  onSelect: (destination: Destination) => void;
}) {
  const group = useId();
  const [interactive, setInteractive] = useState(false);
  const [compact, setCompact] = useState(false);
  const { origin, hostname } = new URL(links.outputUrl);
  const local = hostname === 'localhost' || hostname === '[::1]' || hostname.startsWith('127.');
  const output = {
    label: 'Output',
    option: 'Interactive preview',
    checked: interactive,
    setChecked: setInteractive,
    url: interactive ? links.viewerUrl : links.outputUrl,
    path: interactive ? '/preview/' : '/output/',
    hint: interactive
      ? 'Right-click the preview for controls. Turn off Sync viewers to rehearse independently.'
      : 'Use Output as a transparent browser source. It always follows Program.',
  } as const;
  const controller = {
    label: 'Controller',
    option: 'Compact dock layout',
    checked: compact,
    setChecked: setCompact,
    url: compact ? links.dockUrl : links.operatorUrl,
    path: compact ? '/dock/' : '/control/',
    hint: compact
      ? 'Add Controller as a custom browser dock to keep the controls visible.'
      : 'Right-click the graphic in Controller to open the playout controls.',
  } as const;
  const active = selected === 'Output' ? output : controller;
  // Never encode a legacy bookmark containing an operator key.
  const canScan = !local && active.url === origin + active.path;
  return (
    <>
      <div className="preview-playout-links">
        <div className="preview-playout-destinations" role="group" aria-label="Playout links">
          {[output, controller].map(({ label, option, checked, setChecked, url }) => (
            <div className="preview-playout-destination" key={label}>
              <div className="preview-controls-row">
                <input
                  type="radio"
                  name={group}
                  aria-label={`Select ${label}`}
                  title={`Select ${label}`}
                  checked={selected === label}
                  onChange={() => select(label)}
                />
                <a href={url} target="_blank" rel="noreferrer" onClick={() => select(label)}>
                  {label}
                </a>
                <button
                  type="button"
                  aria-label={`Copy ${label.toLowerCase()} link`}
                  onClick={() => {
                    select(label);
                    onCopy(checked ? option : label, url);
                  }}
                >
                  Copy
                </button>
              </div>
              <label className="preview-playout-option">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(event) => {
                    setChecked(event.currentTarget.checked);
                    select(label);
                  }}
                />
                <span>
                  {option}
                  {label === 'Controller' && <small> (for OBS, vMix, etc.)</small>}
                </span>
              </label>
            </div>
          ))}
        </div>
        {canScan && (
          <PlayoutQr label={active.checked ? active.option : active.label} url={active.url} />
        )}
      </div>
      <p className="preview-export-status">{active.hint}</p>
      {local && (
        <p className="preview-export-status">
          These links work only on this computer. To scan from another device, choose Automatic LAN
          or a custom interface in File → Preferences → Network.
        </p>
      )}
    </>
  );
}

export function SharedPlayoutLinks() {
  const { window } = useEditorWindow();
  const { checking, links, preparingName, publicationName, error, retry } =
    useSharedPlayoutEditor();
  const [selected, setSelected] = useState<Destination>('Output');
  const [copyStatus, setCopyStatus] = useState('');
  const [pairingCode, setPairingCode] = useState<SharedPlayoutPairingCode | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingStatus, setPairingStatus] = useState('');
  const [pairingError, setPairingError] = useState('');
  const pairingRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    setPairingCode(null);
    setPairingBusy(false);
    setPairingStatus('');
    setPairingError('');
    setCopyStatus('');
    return () => {
      pairingRequest.current?.abort();
      pairingRequest.current = null;
    };
  }, [links?.dockUrl, links?.dockPairingRequired]);
  useEffect(() => {
    if (!pairingCode) return;
    const timeout = window.setTimeout(
      () => {
        setPairingCode(null);
        setPairingStatus('Pairing code expired. Create a new code.');
      },
      Math.max(0, Math.min(300_000, pairingCode.expiresAt - Date.now())),
    );
    return () => window.clearTimeout(timeout);
  }, [pairingCode, window]);
  const createPairingCode = async () => {
    if (pairingRequest.current) return;
    const controller = new AbortController();
    pairingRequest.current = controller;
    setPairingBusy(true);
    setPairingCode(null);
    setPairingStatus('');
    setPairingError('');
    setCopyStatus('');
    try {
      const code = await createSharedPlayoutPairingCode(
        controller.signal,
        window.fetch.bind(window),
      );
      if (!controller.signal.aborted) setPairingCode(code);
    } catch (cause) {
      if (!controller.signal.aborted)
        setPairingError(
          cause instanceof Error ? cause.message : 'Could not create a pairing code.',
        );
    } finally {
      if (pairingRequest.current === controller) {
        pairingRequest.current = null;
        if (!controller.signal.aborted) setPairingBusy(false);
      }
    }
  };
  const copyLink = async (label: string, url: string) => {
    try {
      await window.navigator.clipboard.writeText(url);
      setCopyStatus(`${label} link copied.`);
    } catch {
      setCopyStatus(`Use the ${label.toLowerCase()} link menu to copy its URL.`);
    }
  };
  const copyPairingCode = async (code: string) => {
    setCopyStatus('');
    try {
      await window.navigator.clipboard.writeText(code);
      setPairingStatus('Pairing code copied.');
    } catch {
      setPairingStatus('Select and copy the pairing code.');
    }
  };

  return (
    <section aria-label="Shared LAN playout" className="preview-playout-share">
      {checking ? (
        <p className="preview-export-status" role="status">
          Checking shared playout…
        </p>
      ) : !links ? (
        <p className="preview-export-status">
          Shared playout is unavailable. Check File → Preferences → Network or start Studio with{' '}
          <code>--playout-port &lt;port&gt;</code>.
        </p>
      ) : (
        <>
          <p className="preview-export-status" role="status">
            {preparingName
              ? `Preparing “${preparingName}” for the shared Live session…`
              : publicationName
                ? `Sharing “${publicationName}” in the Live session.`
                : 'Open a template to start the shared Live session.'}
          </p>
          <PlayoutDestinations
            links={links}
            selected={selected}
            onCopy={copyLink}
            onSelect={(destination) => {
              setSelected(destination);
              setCopyStatus('');
            }}
          />
          {selected === 'Controller' && (
            <>
              <div className="preview-controls-row">
                <button
                  type="button"
                  disabled={pairingBusy}
                  onClick={() => void createPairingCode()}
                >
                  {pairingBusy
                    ? 'Creating code…'
                    : pairingCode
                      ? 'Create new pairing code'
                      : 'Create pairing code'}
                </button>
                {pairingCode && <code aria-label="Browser pairing code">{pairingCode.code}</code>}
                {pairingCode && (
                  <button type="button" onClick={() => void copyPairingCode(pairingCode.code)}>
                    Copy code
                  </button>
                )}
              </div>
              <p className="preview-export-status">
                Enter the code in the Controller browser if prompted. It works once and expires in
                five minutes. A new code replaces the previous one.
                {links.dockPairingRequired === false &&
                  ' The compact dock opens directly on the Studio computer.'}
              </p>
              {pairingStatus && (
                <p className="preview-export-status" role="status">
                  {pairingStatus}
                </p>
              )}
              {pairingError && (
                <p className="preview-validation invalid" role="alert">
                  {pairingError}
                </p>
              )}
            </>
          )}
        </>
      )}
      {error && (
        <>
          <p className="preview-validation invalid" role="alert">
            {error}
          </p>
          <div className="preview-controls-row">
            <button type="button" onClick={() => retry?.()} disabled={preparingName !== null}>
              Retry shared preview
            </button>
          </div>
        </>
      )}
      {copyStatus && (
        <p className="preview-export-status" role="status">
          {copyStatus}
        </p>
      )}
    </section>
  );
}
