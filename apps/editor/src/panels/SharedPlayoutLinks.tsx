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

function PlayoutDestinations({
  links,
  onCopy,
}: {
  links: PlayoutLinks;
  onCopy: (label: string, url: string) => void;
}) {
  const group = useId();
  const [selected, setSelected] = useState('Dock');
  const { origin, hostname } = new URL(links.outputUrl);
  const local = hostname === 'localhost' || hostname === '[::1]' || hostname.startsWith('127.');
  const destinations = [
    { label: 'Viewer', url: links.viewerUrl, path: '/preview/' },
    { label: 'Output', url: links.outputUrl, path: '/output/' },
    { label: 'Operator', url: links.operatorUrl, path: '/control/' },
    { label: 'Dock', url: links.dockUrl, path: '/dock/' },
  ];
  // Never encode a legacy bookmark containing an operator key.
  const scannable = destinations.filter(({ url, path }) => !local && url === origin + path);
  const active = scannable.find(({ label }) => label === selected) ?? scannable[0];
  return (
    <div className="preview-playout-links">
      <div className="preview-playout-destinations" role="group" aria-label="Playout links">
        {destinations.map((destination) => {
          const { label, url } = destination;
          return (
            <div className="preview-controls-row" key={label}>
              {active && (
                <input
                  type="radio"
                  name={group}
                  aria-label={`Show ${label} QR code`}
                  title={`Show ${label} QR code`}
                  disabled={!scannable.includes(destination)}
                  checked={active === destination}
                  onChange={() => setSelected(label)}
                />
              )}
              <a href={url} target="_blank" rel="noreferrer">
                {label} link
              </a>
              <button
                type="button"
                aria-label={`Copy ${label.toLowerCase()} link`}
                onClick={() => onCopy(label, url)}
              >
                Copy
              </button>
            </div>
          );
        })}
      </div>
      {active && <PlayoutQr label={active.label} url={active.url} />}
      {local && (
        <p className="preview-export-status">
          These links work only on this computer. To show QR codes for other devices, start Studio
          with <code>--playout-host &lt;LAN IPv4&gt;</code>.
        </p>
      )}
    </div>
  );
}

export function SharedPlayoutLinks() {
  const { window } = useEditorWindow();
  const { checking, links, preparingName, publicationName, error, retry } =
    useSharedPlayoutEditor();
  const [copyStatus, setCopyStatus] = useState('');
  const [pairingCode, setPairingCode] = useState<SharedPlayoutPairingCode | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingStatus, setPairingStatus] = useState('');
  const [pairingError, setPairingError] = useState('');
  const pairingRequest = useRef<AbortController | null>(null);
  useEffect(() => () => pairingRequest.current?.abort(), []);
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
    try {
      await window.navigator.clipboard.writeText(code);
      setCopyStatus('Pairing code copied.');
    } catch {
      setCopyStatus('Select and copy the pairing code.');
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
          Start Studio with <code>--playout-port &lt;port&gt;</code> to enable shared playout. Set{' '}
          <code>--playout-host &lt;LAN IPv4&gt;</code> for access from other machines.
        </p>
      ) : (
        <>
          <p className="preview-export-status" role="status">
            {preparingName
              ? `Preparing “${preparingName}” for the shared Live session…`
              : publicationName
                ? `The viewer link shows the shared Live session for “${publicationName}”.`
                : 'Open a template to start the shared Live session.'}
          </p>
          <PlayoutDestinations links={links} onCopy={copyLink} />
          <p className="preview-export-status">
            Add the output link as a browser source in OBS or a vision mixer. It shows the graphic
            alone on a transparent page and follows this Live session.
          </p>
          <p className="preview-export-status">
            Add the dock link as a custom browser dock in OBS to control this session from there.
            {links.dockPairingRequired === false &&
              ' The Dock opens directly on the Studio computer.'}{' '}
            The fixed dock and operator links stay the same after Studio restarts.
          </p>
          <div className="preview-controls-row">
            <button type="button" disabled={pairingBusy} onClick={() => void createPairingCode()}>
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
            When the Operator link or Dock asks to pair, enter the code in that browser. Each code
            works once and expires after five minutes. Creating a new code replaces the previous
            one. OBS and Chrome pair separately, and each remembers pairing on reload.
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
