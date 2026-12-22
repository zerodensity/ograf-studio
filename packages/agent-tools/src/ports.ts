import type { AuthoringSession } from '@ograf-editor/authoring-core';
import type { ExportArtifacts, RendererInstallation } from '@ograf-editor/codegen';
import type { FieldValue, Project } from '@ograf-editor/scene-model';
import type { LivePlayoutRequest } from './playoutSchemas';
import type { TemplateTransferRequest } from './templateTransferReview';
import type { BrowserCaptureResult, CaptureComparisonResult } from './browserCaptureResult';

export type {
  BrowserCaptureResult,
  CaptureComparisonResult,
  ResolvedFontResult,
  RuntimeCollectionCaptureResult,
} from './browserCaptureResult';

export interface CompatibilityResult {
  /** Internal response only. Recompile and certify the exact replacement before writing. */
  rendererCandidates?: RendererInstallation[];
  valid: boolean;
  checks: Array<{ id: string; label: string; valid: boolean; errors: string[] }>;
  errors: string[];
}

export interface BrowserCaptureRequest {
  target: 'composition' | 'viewport';
  project: Project;
  compositionId?: string;
  frame: number;
  replayMs?: number;
  maxDimension: number;
  matte: string;
  dataOverrides?: Record<string, FieldValue>;
  /** A picture file to compare the composition capture with, as base64. */
  reference?: { mimeType: string; data: string };
}

/** What a WebM movie of one template is rendered with. */
export interface BrowserVideoRequest {
  project: Project;
  compositionId?: string;
  transparent: boolean;
  holdSeconds: number;
  bitrate?: number;
  /** Longest side of the movie in pixels; the composition's own size when left out. */
  maxDimension?: number;
  blackFrameAtStart?: boolean;
  blackFrameAtEnd?: boolean;
}

export interface BrowserVideoResult {
  mimeType: 'video/webm';
  /** Base64 of the WebM file. */
  data: string;
  bytes: number;
  sha256: string;
  width: number;
  height: number;
  frameRate: number;
  frames: number;
  durationSeconds: number;
}

export interface BrowserStripRequest {
  project: Project;
  compositionId?: string;
  frames: number[];
  columns: number;
  maxDimension: number;
  labelFrames: boolean;
  matte: string;
}

export interface BrowserStripResult extends BrowserCaptureResult {
  frames: number[];
  columns: number;
  rows: number;
  tileWidth: number;
  tileHeight: number;
  compositionWidth: number;
  compositionHeight: number;
}

export interface PublishedCapture extends Omit<BrowserCaptureResult, 'data' | 'comparison'> {
  data: string;
  url: string;
  expiresAt: string;
  /** The comparison's scores, with its difference picture published beside the capture. */
  comparison?: Omit<CaptureComparisonResult, 'data' | 'mimeType'> & { url: string };
}

export interface PublishedStrip extends Omit<BrowserStripResult, 'data' | 'comparison'> {
  data: string;
  url: string;
  expiresAt: string;
}

export interface BrowserMeasureTextRequest {
  project: Project;
  compositionId?: string;
  layerId: string;
  text?: string;
  frame: number;
}

type TextPaintMeasurement = import('@ograf-editor/scene-model').TextPaintMeasurement;
export interface BrowserMeasureTextResult extends Partial<TextPaintMeasurement> {
  layerId: string;
  layerName: string;
  frame: number;
  text: string;
  width: number;
  height: number;
  boxWidth: number;
  boxHeight: number;
  lines: number;
  overflowsParent: boolean;
  clippedBy: 'parent' | 'own-box' | null;
  appliedFontSize: number;
  appliedFitRatio: number;
  appliedShrinkRatio: number;
  degenerate: boolean;
  resolvedFont: {
    requestedFamily: string;
    resolvedFamily: string;
    resolution: 'inferred';
  };
  clippedAt: number | null;
}

export interface EditorBridgeHealth {
  templateSetsReady?: boolean;
  templateTransfersReady?: boolean;
  playoutReady?: boolean;
  connected: boolean;
  responsive: boolean;
  latencyMs: number | null;
  lastHeartbeat: string | null;
  likelyCause: 'tab-throttled' | 'editor-disconnected' | 'editor-updating' | null;
  certificationReady: boolean;
  certificationLikelyCause: string | null;
}

export interface AuthoringProposal {
  id: string;
  title: string;
  description: string;
  sessionId: string;
  baseRevision: number;
  operationTypes: string[];
  operationCount: number;
  previewUrl: string;
  previewExpiresAt: string;
  render: 'frame' | 'strip';
  frames: number[];
  valid: boolean;
  warnings: string[];
  project?: Project;
  compositionId?: string;
}

export interface ProposalDecisionResult {
  status: 'accepted' | 'rejected' | 'stale' | 'error';
  message: string;
  revision?: number;
}

export interface EditorBridgePort {
  /** Set-owned labels for the active child only. They stay outside the editable project. */
  getSetTextureContext?(projectId: string): Pick<Project, 'nodosTextureSlotLabels'> | null;
  requestLivePlayout?(
    request: LivePlayoutRequest,
    timeoutMs?: number,
  ): Promise<Record<string, unknown>>;
  requestTemplateSet?(
    request: TemplateSetRequest,
    timeoutMs?: number,
  ): Promise<Record<string, unknown>>;
  readonly health: EditorBridgeHealth;
  certify(artifacts: ExportArtifacts, timeoutMs?: number): Promise<CompatibilityResult>;
  capture(request: BrowserCaptureRequest, timeoutMs?: number): Promise<PublishedCapture>;
  renderStrip(request: BrowserStripRequest, timeoutMs?: number): Promise<PublishedStrip>;
  /** Renders a movie; the wait ends only when the editor stops reporting progress for `idleMs`. */
  exportVideo?(request: BrowserVideoRequest, idleMs?: number): Promise<BrowserVideoResult>;
  measureText(
    request: BrowserMeasureTextRequest,
    timeoutMs?: number,
  ): Promise<BrowserMeasureTextResult>;
  presentProposal(
    proposal: AuthoringProposal,
    decide: (decision: 'accept' | 'reject') => Promise<ProposalDecisionResult>,
  ): void;
}

interface BasicTemplateSetRequest {
  action: 'read' | 'command' | 'archive' | 'export-coordinated';
  profile?: 'realtime' | 'non-realtime' | 'dual';
  expectedRevision?: string;
  /** Saves a snapshot copy; compact deduplicates source payloads, compatible retains the v5 layout. */
  archiveMode?: 'compact' | 'compatible';
  includeProjects?: boolean;
  resourceUsage?: { slotIds?: string[]; componentIds?: string[] };
  templateIds?: string[];
  offset?: number;
  limit?: number;
  operation?: Record<string, unknown>;
  confirm?: boolean;
}

export type TemplateSetRequest = BasicTemplateSetRequest | TemplateTransferRequest;

export interface AuthoringWorkspacePort {
  readonly root: string;
  list(): Array<{ sessionId: string; revision: number; projectName: string; valid: boolean }>;
  get(sessionId?: string): AuthoringSession;
  create(sessionId: string, project?: Project): AuthoringSession;
  delete(sessionId: string): void;
  open(sessionId: string, inputPath: string): Promise<AuthoringSession>;
  resolveAllowedPath(input: string): string;
}
