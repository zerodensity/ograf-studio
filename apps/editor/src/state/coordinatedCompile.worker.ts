import {
  buildCoordinatedProjectSetArtifacts,
  buildCoordinatedFileArtifacts,
} from './coordinatedCompile';
import type { ProjectSetDocument } from './projectSet';
import type { ExportProfile } from '@ograf-editor/codegen';
import type { InstalledStudioPlugin } from './pluginSettingsStore';
const scope = self as unknown as {
  onmessage:
    | ((
        event: MessageEvent<{
          set: ProjectSetDocument;
          profile?: ExportProfile;
          forExport?: boolean;
          installed?: readonly InstalledStudioPlugin[];
        }>,
      ) => void)
    | null;
  postMessage(value: unknown): void;
};
scope.onmessage = async (event) => {
  try {
    const started = performance.now();
    const { set, profile, installed, forExport } = event.data;
    const result = forExport
      ? await buildCoordinatedFileArtifacts(set, profile, installed)
      : { artifacts: buildCoordinatedProjectSetArtifacts(set, profile, installed) };
    scope.postMessage({ type: 'complete', ...result, elapsedMs: performance.now() - started });
  } catch (cause) {
    scope.postMessage({
      type: 'error',
      message: cause instanceof Error ? cause.message : String(cause),
    });
  }
};
