/** Archive limit before base64 encoding. The editor bridge frames the encoded message separately. */
export const MAX_TEMPLATE_SET_MCP_ARCHIVE_BYTES = 64 * 1024 * 1024;

export const LOCAL_BRANDING_TEMPLATE_SET_ARCHIVE_SCHEMA_VERSION = 7;

export type TemplateSetArchiveMode = 'compact' | 'compatible';

export interface TemplateSetArchiveRequest {
  action: 'archive';
  expectedRevision: string;
  archiveMode?: TemplateSetArchiveMode;
}

export interface TemplateSetArchiveResult {
  revision: string;
  name: string;
  archiveMode: TemplateSetArchiveMode;
  schemaVersion: 5 | 6 | typeof LOCAL_BRANDING_TEMPLATE_SET_ARCHIVE_SCHEMA_VERSION;
  archiveBase64: string;
  archiveBytes: number;
  templateCount: number;
  sha256: string;
}

export interface CoordinatedExportRequest {
  action: 'export-coordinated';
  expectedRevision: string;
  profile: 'realtime' | 'non-realtime' | 'dual';
  format?: 'zip' | 'html';
}
