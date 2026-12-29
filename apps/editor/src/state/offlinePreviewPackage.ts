import {
  buildIndependentPreviewHtml,
  buildOfflinePreviewHtml,
  getOfflinePreviewFileName,
  type ExportArtifacts,
  type IndependentPreviewMember,
  type NodosPlaybackOptions,
} from '@ograf-editor/codegen';

export type ExportFileFormat = 'zip' | 'html' | 'both';
export type ExportFileSaveStatus = 'saved' | 'cancelled' | 'downloaded' | 'prepared';

export interface ExportFile {
  format: Exclude<ExportFileFormat, 'both'> | 'webm';
  fileName: string;
  blob: Blob;
}

export interface ExportFileSaveResult extends Pick<ExportFile, 'format' | 'fileName'> {
  saveResult: ExportFileSaveStatus;
}

export const HTML_FILE_TYPES = [
  { description: 'Standalone HTML preview', accept: { 'text/html': ['.html'] } },
];

/** The HTML player uses the exact certified manifest, code and assets. */
export function createStandaloneHtmlFile(
  artifacts: ExportArtifacts,
  fileNameSuffix = '',
  nodosPlayback?: NodosPlaybackOptions,
): ExportFile {
  return htmlFile(
    `${artifacts.manifest.name}${fileNameSuffix}`,
    buildOfflinePreviewHtml(artifacts, nodosPlayback),
  );
}

export function createIndependentHtmlFile(
  name: string,
  members: IndependentPreviewMember[],
  fileNameSuffix = '',
  nodosPlayback?: NodosPlaybackOptions,
): ExportFile {
  return htmlFile(
    `${name}${fileNameSuffix}`,
    buildIndependentPreviewHtml(name, members, nodosPlayback),
  );
}

function htmlFile(name: string, body: string): ExportFile {
  return {
    format: 'html',
    fileName: getOfflinePreviewFileName({ manifest: { name } }),
    blob: new Blob([body], { type: 'text/html;charset=utf-8' }),
  };
}
