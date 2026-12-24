import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  rendererPluginKey,
  studioPluginReference,
  type RendererPluginSnapshot,
} from '@ograf-editor/scene-model';
import { useEditorWindow } from '../layout/EditorWindow';
import { chartRendererUpgradeOffers } from '../state/chartRendererUpgrade';
import { useConfigurationRequestStore } from '../state/configurationRequestStore';
import { runDiscreteHistoryStep } from '../state/historyStore';
import {
  inspectPluginLoad,
  groupPluginRequirements,
  installReviewedRenderers,
  type PluginLoadWarning,
} from '../state/pluginLoadWarnings';
import {
  isInstalledChartPlugin,
  useRendererPluginSettingsStore,
} from '../state/pluginSettingsStore';
import { parseRendererPluginFile } from '../state/rendererPluginBundles';
import { activateProjectSetTemplate } from '../state/projectSetSession';
import { useProjectSetStore } from '../state/projectSetStore';
import { useProjectStore } from '../state/projectStore';
import { useStartupScreenStore } from '../state/startupScreenStore';
import { useMovableDialog } from './useMovableDialog';
import './WorkspaceDialogs.css';
import './PluginLoadWarningDialog.css';

type Requirement = ReturnType<typeof groupPluginRequirements>[number] & {
  located?: RendererPluginSnapshot;
  restorable?: boolean;
};

interface ResolutionActions {
  busy: boolean;
  isActive: (warning: PluginLoadWarning) => boolean;
  onReview: (warning: PluginLoadWarning) => void;
  onUseInstalled: (warning: PluginLoadWarning) => void;
  onEnableSaved: (warning: PluginLoadWarning) => void;
  onOpenTemplate: (warning: PluginLoadWarning) => void;
  onInstall: (keys: string[]) => void;
  onLocate: (warning: PluginLoadWarning) => void;
  onRestore: (warning: PluginLoadWarning, snapshot?: RendererPluginSnapshot) => void;
}

/** Loading never grants trust or changes authored renderer pins. */
export function PluginLoadWarningDialogHost() {
  const project = useProjectStore((state) => state.project);
  const loadRevision = useProjectStore((state) => state.documentLoadRevision);
  const projectSet = useProjectSetStore((state) => state.projectSet);
  const activeTemplateId = useProjectSetStore((state) => state.activeTemplateId);
  const installed = useRendererPluginSettingsStore((state) => state.installed);
  const initialized = useRendererPluginSettingsStore((state) => state.initialized);
  const loading = useRendererPluginSettingsStore((state) => state.loading);
  const welcomeVisible = useStartupScreenStore((state) => state.visible);
  const { window: owner, document } = useEditorWindow();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const fileTarget = useRef<PluginLoadWarning | null>(null);
  const [located, setLocated] = useState<{ key: string; snapshot: RendererPluginSnapshot } | null>(
    null,
  );
  const announcedDocument = useRef<string | null>(null);
  const { warnings, installable } = useMemo(
    () =>
      inspectPluginLoad({ project, projectSet, activeTemplateId, installed, initialized, loading }),
    [project, projectSet, activeTemplateId, installed, initialized, loading],
  );
  const documentKey = `${projectSet?.id ?? project.id}:${loadRevision}`;
  useEffect(() => {
    if (!initialized || loading || welcomeVisible) return;
    if (announcedDocument.current !== documentKey) {
      announcedDocument.current = documentKey;
      fileTarget.current = null;
      setLocated(null);
      setError('');
      setOpen(warnings.length > 0);
    } else if (!warnings.length) {
      setOpen(false);
      setLocated(null);
      setError('');
    }
  }, [documentKey, initialized, loading, welcomeVisible, warnings]);
  const isActive = (warning: PluginLoadWarning) =>
    warning.projectId === project.id &&
    (projectSet ? warning.templateId === activeTemplateId : warning.templateId === null);
  const currentReport = () => {
    const state = useProjectStore.getState();
    const session = useProjectSetStore.getState();
    const settings = useRendererPluginSettingsStore.getState();
    if (
      state.documentLoadRevision !== loadRevision ||
      state.project.id !== project.id ||
      session.projectSet?.id !== projectSet?.id ||
      session.activeTemplateId !== activeTemplateId ||
      !settings.initialized ||
      settings.loading
    )
      throw new Error('The document or plugins changed. Review the current requirements.');
    return inspectPluginLoad({
      project: state.project,
      projectSet: session.projectSet,
      activeTemplateId: session.activeTemplateId,
      installed: settings.installed,
      initialized: true,
    });
  };
  const run = async (action: () => void | Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      if (announcedDocument.current === documentKey) {
        setError(cause instanceof Error ? cause.message : String(cause));
        setOpen(true);
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const review = (warning: PluginLoadWarning) => {
    void run(() => {
      if (!isActive(warning) && warning.templateId) activateProjectSetTemplate(warning.templateId);
      setOpen(false);
      useConfigurationRequestStore
        .getState()
        .openSettings(
          warning.reference?.id,
          'chart',
          warning.reference ? rendererPluginKey(warning.reference) : undefined,
        );
    });
  };
  const useInstalled = (warning: PluginLoadWarning) =>
    run(() => {
      if (!warning.reference || !warning.replacement || !isActive(warning))
        throw new Error('Open the affected template before changing its renderer.');
      const state = useProjectStore.getState();
      const session = useProjectSetStore.getState();
      if (
        state.project.id !== warning.projectId ||
        state.documentLoadRevision !== loadRevision ||
        (warning.templateId !== null && session.activeTemplateId !== warning.templateId)
      )
        throw new Error('The document changed. Review the current warning before updating.');
      const offer = chartRendererUpgradeOffers(
        state.project,
        useRendererPluginSettingsStore.getState().installed,
        session.projectSet,
        session.activeTemplateId,
      ).find(
        (candidate) =>
          rendererPluginKey(candidate.from) === rendererPluginKey(warning.reference!) &&
          rendererPluginKey(studioPluginReference(candidate.to)) ===
            rendererPluginKey(warning.replacement!),
      );
      if (!offer || offer.errors.length)
        throw new Error(
          'The renderer or document changed. Review its current compatibility before updating.',
        );
      runDiscreteHistoryStep(
        () =>
          useProjectStore.getState().upgradeChartRenderer(warning.reference!, warning.replacement!),
        'Update chart renderer',
      );
    });
  const enableSaved = (warning: PluginLoadWarning) =>
    run(() => {
      if (
        !warning.reference ||
        !currentReport().warnings.some((w) => w.key === warning.key && w.reason === 'disabled')
      )
        throw new Error('Review and trust the exact saved plugin before enabling it.');
      useRendererPluginSettingsStore.getState().setEnabled(warning.reference, true);
    });
  const assertMissing = (warning: PluginLoadWarning) => {
    if (
      !isActive(warning) ||
      !warning.reference ||
      warning.reason !== 'missing-bundle' ||
      !currentReport().warnings.some((w) => w.key === warning.key)
    )
      throw new Error('The chart requirement changed. Review the current template.');
    return warning.reference;
  };
  const locate = (warning: PluginLoadWarning) => {
    fileTarget.current = warning;
    fileInput.current?.click();
  };
  const readFile = (file: File | undefined) => {
    const warning = fileTarget.current;
    fileTarget.current = null;
    if (!file || !warning) return;
    setLocated(null);
    void run(async () => {
      const snapshot = await parseRendererPluginFile(file);
      const ref = assertMissing(warning);
      if (rendererPluginKey(studioPluginReference(snapshot)) !== rendererPluginKey(ref))
        throw new Error(
          `Choose the exact saved build of ${ref.id} ${ref.version}. The selected file does not match.`,
        );
      setLocated({ key: warning.key, snapshot });
      setOpen(true);
    });
  };
  const restore = (warning: PluginLoadWarning, snapshot?: RendererPluginSnapshot) =>
    run(async () => {
      const ref = assertMissing(warning);
      if (snapshot) {
        if (rendererPluginKey(studioPluginReference(snapshot)) !== rendererPluginKey(ref))
          throw new Error('The selected plugin does not match the missing renderer.');
        await useRendererPluginSettingsStore.getState().install(snapshot);
        assertMissing(warning);
      }
      runDiscreteHistoryStep(
        () => useProjectStore.getState().restoreMissingChartRenderer(ref),
        'Restore missing chart renderer',
      );
      setLocated(null);
    });

  if (!warnings.length || welcomeVisible) return null;
  const rows: Requirement[] = groupPluginRequirements(warnings, installable, isActive).map(
    (row) => {
      const { warning } = row;
      if (warning.reason !== 'missing-bundle' || !warning.reference || !isActive(warning))
        return row;
      const refKey = rendererPluginKey(warning.reference);
      const local = installed
        .filter(isInstalledChartPlugin)
        .find(
          (entry) =>
            entry.trusted &&
            entry.enabled &&
            rendererPluginKey(studioPluginReference(entry.snapshot)) === refKey,
        );
      return {
        ...row,
        restorable: Boolean(local),
        located: !local && located?.key === warning.key ? located.snapshot : undefined,
      };
    },
  );
  const actions: ResolutionActions = {
    busy,
    isActive,
    onReview: review,
    onUseInstalled: useInstalled,
    onEnableSaved: enableSaved,
    onLocate: locate,
    onRestore: restore,
    onInstall: (keys) =>
      run(() =>
        installReviewedRenderers(
          keys,
          () => currentReport().installable,
          (snapshot) => useRendererPluginSettingsStore.getState().install(snapshot),
        ),
      ),
    onOpenTemplate: (warning) =>
      run(() => {
        if (warning.templateId) activateProjectSetTemplate(warning.templateId);
      }),
  };
  const affected = new Set(warnings.map((warning) => warning.templateId ?? warning.projectId)).size;
  const single = rows.length === 1 ? rows[0] : undefined;
  // Mixed requirements need separate decisions. Only offer bulk trust alongside
  // the complete list of builds it will approve.
  const bulkBanner = !open && rows.length > 1 && rows.every((row) => row.embedded);
  return (
    <>
      <input
        key={documentKey}
        ref={fileInput}
        hidden
        type="file"
        accept=".ogsplugin.zip"
        aria-label="Locate chart plugin"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          readFile(file);
        }}
      />
      <section
        className="plugin-load-warning-banner"
        role="alert"
        aria-label="Plugin mismatch warning"
      >
        <span aria-hidden="true">⚠</span>
        <strong>Charts cannot render</strong>
        {single ? (
          <span>
            {single.warning.pluginName} {single.warning.reference?.version}
            {single.embedded && (
              <> · {publisher(single.embedded)} · Runs JavaScript with access to this project</>
            )}
          </span>
        ) : bulkBanner ? (
          <span className="plugin-load-banner-builds">
            {rows.map(
              ({ key, embedded }) =>
                embedded && (
                  <span key={key}>
                    {embedded.manifest.name} {embedded.manifest.version} · {publisher(embedded)}
                  </span>
                ),
            )}
            <span>Runs JavaScript with access to this project</span>
          </span>
        ) : (
          <span>
            {rows.length} plugin requirements in {affected}{' '}
            {affected === 1 ? 'template' : 'templates'}
          </span>
        )}
        {!open && (
          <div className="plugin-load-warning-actions">
            {single && !single.located && <RowActions row={single} actions={actions} compact />}
            {bulkBanner && (
              <button
                type="button"
                disabled={busy}
                onClick={() => actions.onInstall(rows.map((row) => row.key))}
              >
                Trust &amp; Install All ({rows.length})
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => setOpen(true)}>
              Review plugins…
            </button>
          </div>
        )}
      </section>
      {open &&
        createPortal(
          <PluginLoadWarningDialog
            rows={rows}
            documentName={projectSet?.name ?? project.name}
            actions={actions}
            error={error}
            owner={owner}
            onClose={() => {
              if (!running.current) setOpen(false);
            }}
          />,
          document.body,
        )}
    </>
  );
}

const publisher = (bundle: RendererPluginSnapshot) =>
  bundle.manifest.author ? `Publisher (declared) — ${bundle.manifest.author}` : 'Publisher unknown';
const reasonText: Record<PluginLoadWarning['reason'], string> = {
  unconfigured: 'No chart renderer has been selected.',
  'invalid-reference': 'The saved renderer reference is invalid.',
  'missing-bundle': 'The renderer code is missing from the document.',
  'invalid-bundle': 'The saved renderer bundle could not be verified.',
  'not-installed': 'This exact renderer build is not installed in Studio.',
  disabled: 'The saved renderer is disabled in Studio.',
  untrusted: 'The saved renderer has not been trusted in Studio.',
  'content-mismatch': 'The saved renderer code differs from the installed build.',
  incompatible: 'This renderer does not support the saved chart settings.',
};

function RowActions({
  row,
  actions,
  compact = false,
}: {
  row: Requirement;
  actions: ResolutionActions;
  compact?: boolean;
}) {
  const { warning, embedded, located, restorable } = row;
  const { busy } = actions;
  const active = actions.isActive(warning);
  const replacement = active && warning.replacement && !warning.replacementErrors.length;
  const missing = warning.reason === 'missing-bundle' && active;
  return (
    <>
      {embedded && (
        <button
          type="button"
          disabled={busy}
          className="workspace-primary-action"
          onClick={() => actions.onInstall([row.key])}
        >
          Trust &amp; Install
        </button>
      )}
      {missing && (restorable || located) && (
        <button
          type="button"
          disabled={busy}
          className="workspace-primary-action"
          onClick={() => actions.onRestore(warning, located)}
        >
          {located ? 'Trust & Install' : 'Restore saved renderer'}
        </button>
      )}
      {missing && !restorable && !located && (
        <button type="button" disabled={busy} onClick={() => actions.onLocate(warning)}>
          Locate plugin…
        </button>
      )}
      {warning.reason === 'disabled' && (
        <button
          type="button"
          className="workspace-primary-action"
          disabled={busy}
          onClick={() => actions.onEnableSaved(warning)}
        >
          Enable
        </button>
      )}
      {replacement && (
        <button
          type="button"
          disabled={busy}
          onClick={() => actions.onUseInstalled(warning)}
          title="Update the template to use this trusted renderer. You can undo this change."
        >
          Use installed renderer
        </button>
      )}
      {!active &&
        warning.templateId &&
        (!embedded || warning.replacement) &&
        warning.reason !== 'disabled' && (
          <button type="button" disabled={busy} onClick={() => actions.onOpenTemplate(warning)}>
            Open affected template
          </button>
        )}
      {!compact && !embedded && !missing && warning.reason !== 'disabled' && !replacement && (
        <button type="button" disabled={busy} onClick={() => actions.onReview(warning)}>
          Review plugin settings…
        </button>
      )}
    </>
  );
}

function RequirementCard({
  row,
  actions,
  documentName,
}: {
  row: Requirement;
  actions: ResolutionActions;
  documentName: string;
}) {
  const { warning, templates, charts, embedded, located, restorable } = row;
  const { reference, replacement } = warning;
  const bundle = embedded ?? located;
  const manifest = bundle?.manifest;
  return (
    <article className="plugin-load-warning-item">
      <div className="plugin-load-warning-heading">
        <strong>
          {manifest?.name ?? warning.pluginName} {reference?.version}
        </strong>
        <span>
          {charts} {charts === 1 ? 'chart' : 'charts'}
        </span>
      </div>
      {(templates.length > 1 || templates[0] !== documentName) && (
        <p className="plugin-load-origin">{templates.join(' · ')}</p>
      )}
      {bundle ? (
        <p>
          {publisher(bundle)} · {embedded ? 'Included in project' : 'Selected file'}
        </p>
      ) : (
        <p>{reasonText[warning.reason]}</p>
      )}
      {(located || restorable) && (
        <p>Restores the exact build to this template. Save to keep the change.</p>
      )}
      {replacement && (
        <p className="plugin-load-warning-build">
          Available <strong>{replacement.version}</strong> · Installed, enabled and trusted
          {reference?.version === replacement.version && (
            <> · The version numbers match, but these are different renderer builds.</>
          )}
        </p>
      )}
      {reference && (
        <details>
          <summary>Technical details</summary>
          <dl>
            <dt>Plugin ID</dt>
            <dd>{reference.id}</dd>
            <dt>Saved SHA-256</dt>
            <dd>
              <code>{reference.sha256}</code>
            </dd>
            {replacement && (
              <>
                <dt>Installed SHA-256</dt>
                <dd>
                  <code>{replacement.sha256}</code>
                </dd>
              </>
            )}
            {manifest && (
              <>
                <dt>License</dt>
                <dd>{manifest.license} (declared)</dd>
                {manifest.library && (
                  <>
                    <dt>Library</dt>
                    <dd>
                      {[manifest.library.name, manifest.library.version, manifest.library.license]
                        .filter(Boolean)
                        .join(' · ')}
                    </dd>
                  </>
                )}
                <dt>Chart types</dt>
                <dd>{manifest.presets.join(', ')}</dd>
              </>
            )}
          </dl>
          {warning.replacementErrors.length > 0 && (
            <ul>
              {warning.replacementErrors.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
          <button type="button" disabled={actions.busy} onClick={() => actions.onReview(warning)}>
            Plugin settings…
          </button>
        </details>
      )}
      <div className="plugin-load-warning-actions">
        <RowActions row={row} actions={actions} />
      </div>
    </article>
  );
}

interface WarningDialogProps {
  rows: Requirement[];
  documentName: string;
  actions: ResolutionActions;
  error: string;
  owner: Window;
  onClose: () => void;
}

export function PluginLoadWarningDialog({
  rows,
  documentName,
  actions,
  error,
  owner,
  onClose,
}: WarningDialogProps) {
  const dialog = useRef<HTMLElement>(null);
  const movable = useMovableDialog(dialog);
  const keys = rows.filter((r) => r.embedded).map((r) => r.key);
  const hasTrust = keys.length > 0 || rows.some((r) => r.located);
  useEffect(() => {
    const previous = owner.document.activeElement as HTMLElement | null;
    // Opening a document must never focus a trust button that Enter can activate.
    dialog.current?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, [owner]);
  return (
    <div
      className="workspace-dialog-backdrop plugin-load-warning-backdrop"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <section
        ref={dialog}
        {...movable.dialogProps}
        className="workspace-dialog plugin-load-warning-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="plugin-warning-title"
        aria-describedby={
          hasTrust
            ? 'plugin-warning-description plugin-trust-description'
            : 'plugin-warning-description'
        }
        aria-busy={actions.busy}
        tabIndex={-1}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Escape') {
            event.preventDefault();
            if (!actions.busy) onClose();
          }
          if (event.key === 'Tab') {
            const controls = [
              ...(dialog.current?.querySelectorAll<HTMLElement>(
                'button:not(:disabled), summary, [data-movable-dialog-handle]',
              ) ?? []),
            ].filter((element) => element.getClientRects().length > 0);
            const index = controls.indexOf(owner.document.activeElement as HTMLElement);
            if (
              index < 0 ||
              (event.shiftKey && index === 0) ||
              (!event.shiftKey && index === controls.length - 1)
            ) {
              event.preventDefault();
              (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
            }
          }
        }}
      >
        <header {...movable.handleProps}>
          <div>
            <h2 id="plugin-warning-title">
              <span aria-hidden="true">⚠ </span>Plugin mismatch — charts unavailable
            </h2>
            <p>{documentName}</p>
          </div>
          <button
            type="button"
            disabled={actions.busy}
            aria-label="Close plugin mismatch warning"
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <div className="workspace-dialog-content">
          <p id="plugin-warning-description">
            Resolve these plugins to render and export the affected charts. Your chart data,
            animation and rules are preserved.
          </p>
          {hasTrust && (
            <p id="plugin-trust-description" className="plugin-load-warning-trust">
              Only trust plugins from sources you know. Installing lets their JavaScript run with
              Studio’s access to your project.
            </p>
          )}
          <div className="plugin-load-warning-list">
            {rows.map((row) => (
              <RequirementCard
                key={row.key}
                row={row}
                actions={actions}
                documentName={documentName}
              />
            ))}
          </div>
          {rows.some((r) => r.warning.replacement) && (
            <p className="plugin-load-warning-note">
              Using an installed renderer changes the template. You can undo it or save to keep it.
            </p>
          )}
        </div>
        {error && (
          <div role="alert" className="workspace-dialog-error plugin-load-warning-error">
            {error}
          </div>
        )}
        <footer>
          <button type="button" disabled={actions.busy} onClick={onClose}>
            Continue without {rows.length === 1 ? 'plugin' : 'plugins'}
          </button>
          {actions.busy ? (
            <span role="status">Resolving plugins…</span>
          ) : (
            keys.length > 1 && (
              <button
                className="workspace-primary-action"
                type="button"
                onClick={() => actions.onInstall(keys)}
              >
                Trust &amp; Install All ({keys.length})
              </button>
            )
          )}
        </footer>
      </section>
    </div>
  );
}
