import { useEffect, useRef, useState } from 'react';
import { PLAYOUT_IMAGE_FILE_ACCEPT } from '@ograf-editor/ui-kit/playout-image-file';
import { PlayoutImageRequest } from './playoutImageRequest';
import './PlayoutImageInput.css';

export function PlayoutImageInput({
  label,
  value,
  scopeKey,
  onChange,
  disabled = false,
  maxDataBytes,
  onPendingChange,
}: {
  label: string;
  value: string;
  scopeKey: string;
  onChange(value: string): void;
  disabled?: boolean;
  maxDataBytes?: number;
  onPendingChange?(pending: boolean): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const request = useRef(new PlayoutImageRequest());
  const pendingChanged = useRef(onPendingChange);
  pendingChanged.current = onPendingChange;
  const latest = useRef({ scopeKey, value, disabled, maxDataBytes });
  latest.current = { scopeKey, value, disabled, maxDataBytes };
  const [status, setStatus] = useState<{
    scopeKey: string;
    value: string;
    maxDataBytes?: number;
    busy: boolean;
    error: string;
  } | null>(null);
  const [picked, setPicked] = useState<{ value: string; name: string } | null>(null);
  const embedded = value.startsWith('data:');
  const shown =
    status?.scopeKey === scopeKey &&
    status.value === value &&
    status.maxDataBytes === maxDataBytes &&
    !disabled
      ? status
      : null;
  useEffect(() => {
    const activeRequest = request.current;
    return () => {
      activeRequest.cancel();
      pendingChanged.current?.(false);
    };
  }, [scopeKey, value, disabled, maxDataBytes]);

  const cancel = () => {
    request.current.cancel();
    setStatus(null);
    pendingChanged.current?.(false);
  };
  const choose = async (file: File, document: Document) => {
    const started = { scopeKey, value, disabled, maxDataBytes };
    const current = () => {
      const now = latest.current;
      return (
        !now.disabled &&
        now.scopeKey === started.scopeKey &&
        now.value === started.value &&
        now.maxDataBytes === started.maxDataBytes &&
        input.current?.isConnected === true &&
        !input.current?.matches(':disabled')
      );
    };
    if (!current()) return;
    setStatus({ scopeKey, value, maxDataBytes, busy: true, error: '' });
    pendingChanged.current?.(true);
    try {
      const image = await request.current.read(
        file,
        document,
        maxDataBytes === undefined ? {} : { maxDataBytes },
        current,
      );
      if (!image || !current()) return;
      setPicked(image);
      setStatus(null);
      pendingChanged.current?.(false);
      onChange(image.value);
    } catch (cause) {
      if (!current()) return;
      setStatus({
        scopeKey,
        value,
        maxDataBytes,
        busy: false,
        error: cause instanceof Error ? cause.message : 'The image could not be opened.',
      });
      pendingChanged.current?.(false);
    }
  };
  return (
    <div className="playout-image-input">
      <input
        type="text"
        aria-label={label}
        disabled={disabled}
        value={embedded ? '' : value}
        placeholder={
          embedded ? 'Local image selected · paste a URL to replace' : 'https://… or image path'
        }
        onChange={(event) => {
          cancel();
          setPicked(null);
          onChange(event.currentTarget.value);
        }}
      />
      <div className="playout-image-actions">
        <button type="button" disabled={disabled} onClick={() => input.current?.click()}>
          Choose image…
        </button>
        {value && (
          <button
            type="button"
            disabled={disabled}
            aria-label={`Clear ${label} image`}
            onClick={() => {
              cancel();
              setPicked(null);
              onChange('');
            }}
          >
            Clear
          </button>
        )}
        <span
          className="playout-image-name"
          title={picked?.value === value ? picked.name : undefined}
        >
          {shown?.busy
            ? 'Loading image…'
            : embedded
              ? picked?.value === value
                ? picked.name
                : 'Local image'
              : ''}
        </span>
      </div>
      <input
        ref={input}
        type="file"
        accept={PLAYOUT_IMAGE_FILE_ACCEPT}
        aria-label={`Choose ${label} image file`}
        disabled={disabled}
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          const document = event.currentTarget.ownerDocument;
          event.currentTarget.value = '';
          if (file) void choose(file, document);
        }}
      />
      {maxDataBytes !== undefined && (
        <small className="playout-image-limit">
          Local image budget: {Math.floor(maxDataBytes / 1024)} KiB encoded. Use an image URL for
          larger files.
        </small>
      )}
      {shown?.error && <small role="alert">{shown.error}</small>}
    </div>
  );
}
