import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { isIP } from 'node:net';
import { extname } from 'node:path';
import express, {
  type Express,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import * as z from 'zod/v4';
import {
  MAX_PLAYOUT_DATA_BYTES,
  MAX_PLAYOUT_REQUEST_BYTES,
} from '@ograf-editor/agent-tools/playout';
import { validateManifest } from '@ograf-editor/validation';
import { createSharedPlayoutOperatorKey } from './sharedPlayoutOperatorKey';
import { createSharedPlayoutPairing } from './sharedPlayoutPairing';

export const SHARED_PLAYOUT_ASSET_FILES = [
  'shared-playout.html',
  'shared-playout-pair.html',
  'shared-playout.js',
  'shared-input.js',
  'ograf-player.js',
  'preview-controls.css',
  'preview-font.ttf',
] as const;

type AssetName = (typeof SHARED_PLAYOUT_ASSET_FILES)[number];
export type SharedPlayoutAssetPaths = Readonly<Record<AssetName, string>>;
type Assets = ReadonlyMap<AssetName, Buffer>;

export async function loadSharedPlayoutAssets(embedded?: SharedPlayoutAssetPaths): Promise<Assets> {
  return new Map(
    await Promise.all(
      SHARED_PLAYOUT_ASSET_FILES.map(async (name) => {
        const path =
          embedded?.[name] ??
          new URL(
            name === 'preview-controls.css'
              ? '../../editor/src/panels/PreviewExportPanel.css'
              : name === 'preview-font.ttf'
                ? '../../editor/src/assets/font-library/nunito.ttf'
                : `../../../packages/ograf-web-player/${name}`,
            import.meta.url,
          );
        return [name, await readFile(path)] as const;
      }),
    ),
  );
}

const MAX_PUBLISH_BODY_BYTES = 48 * 1024 * 1024;
const ID = z.string().min(1).max(256);
const commandData = z.record(z.string(), z.unknown()).refine((data) => {
  let count = 0;
  const visit = (value: unknown, depth: number): boolean => {
    if (++count > 4096 || depth > 16) return false;
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
    if (typeof value === 'number') return Number.isFinite(value);
    return (
      typeof value === 'object' &&
      Object.entries(value).every(
        ([key, child]) =>
          key !== '__proto__' &&
          key !== 'constructor' &&
          key !== 'prototype' &&
          visit(child, depth + 1),
      )
    );
  };
  return visit(data, 0) && Buffer.byteLength(JSON.stringify(data)) <= MAX_PLAYOUT_DATA_BYTES;
});

const commandSchema = z.discriminatedUnion('kind', [
  z
    .strictObject({ kind: z.literal('play'), delta: z.int().optional(), goto: z.int().optional() })
    .refine(({ delta, goto }) => delta === undefined || goto === undefined),
  z.strictObject({ kind: z.literal('stop') }),
  z.strictObject({ kind: z.literal('update'), data: commandData }),
  z.strictObject({ kind: z.literal('action'), actionId: ID, payload: commandData.optional() }),
  // A standalone Take is admitted once but replays as the existing update and play commands.
  z.strictObject({ kind: z.literal('take'), goto: z.int().nonnegative(), data: commandData }),
]);

const requestSchema = z.strictObject({
  publicationId: ID,
  requestId: ID,
  expectedRevision: z.int().nonnegative(),
  command: commandSchema,
});

const modeSchema = z.strictObject({ syncViewers: z.boolean() });

const feedTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('graphic') }),
  z.strictObject({ kind: z.literal('slot'), slotId: ID, stateId: ID }),
]);

const feedSchema = z.strictObject({
  publicationId: ID,
  manifestRevision: z.int().positive().optional(),
  target: feedTargetSchema,
  data: commandData,
});

const inputPosition = z.strictObject({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
});
const inputTarget = z.strictObject({
  layerId: ID,
  slotId: ID.optional(),
  stateId: ID.optional(),
  sharedKey: ID.optional(),
});
const graphicInput = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('pointer-move'), position: inputPosition }),
  z.strictObject({ type: z.literal('pointer-leave') }),
  z.strictObject({
    type: z.enum([
      'pointer-enter',
      'pointer-exit',
      'pointer-down',
      'pointer-up',
      'pointer-cancel',
      'click',
      'double-click',
    ]),
    target: inputTarget,
    position: inputPosition.optional(),
    relatedLayerId: ID.optional(),
  }),
  z.strictObject({
    type: z.enum(['key-down', 'key-up']),
    key: z.string().min(1).max(64),
    ctrlKey: z.boolean().optional(),
    altKey: z.boolean().optional(),
    shiftKey: z.boolean().optional(),
    metaKey: z.boolean().optional(),
    repeat: z.boolean().optional(),
  }),
]);
const inputRequest = z.strictObject({
  publicationId: ID,
  requestId: ID,
  clientId: ID,
  syncVersion: z.int().nonnegative(),
  input: graphicInput,
});

const slotControlSchema = z.looseObject({
  properties: z.record(
    z.string(),
    z.looseObject({
      properties: z.looseObject({ stateId: z.looseObject({ enum: z.array(z.string()) }) }),
    }),
  ),
});

const publishSchema = z.strictObject({
  manifestFileName: z.string().min(1).max(512),
  manifest: z.looseObject({
    main: z.literal('main.js'),
    supportsRealTime: z.literal(true),
    schema: z.looseObject({ properties: z.record(z.string(), z.unknown()).optional() }).optional(),
    customActions: z.array(z.looseObject({ id: z.string() })).optional(),
  }),
  mainJs: z.string().min(1),
  resources: z
    .array(
      z.strictObject({ path: z.string().min(1).max(512), data: z.string(), base64: z.boolean() }),
    )
    .max(1024),
});

/** `replaces` names the publication this one updates; Program then keeps its place in the session. */
const packagePublishSchema = publishSchema.extend({ replaces: ID.optional() });

const plainSetPublishSchema = z.strictObject({
  replaces: ID.optional(),
  plainSet: z.strictObject({
    activeTemplateId: ID,
    templates: z
      .array(publishSchema.extend({ id: ID, name: z.string().trim().min(1).max(256) }))
      .min(1)
      .max(256),
  }),
});
const takeTemplateSchema = z.strictObject({
  publicationId: ID,
  expectedRevision: z.int().nonnegative(),
  templateId: ID,
  data: commandData.optional(),
});

type SubmittedCommand = z.infer<typeof commandSchema>;
type Command = Exclude<SubmittedCommand, { kind: 'take' }>;
type JournalEntry = { revision: number; command: Command };
type FeedTarget = z.infer<typeof feedTargetSchema>;
type FeedEntry = z.infer<typeof feedSchema> & { sequence: number };
type RetainedFeed = { entry: FeedEntry; bytes: number };
/** `output` is the on-air page for a browser source: view-only, and it never leaves the shared session. */
type Audience = 'viewer' | 'output' | 'operator' | 'studio';
type PreparedPackage = {
  assetToken: string;
  manifestFileName: string;
  manifestPath: string;
  studioManifestUrl: string;
  bytes: number;
  stepCount?: number;
  dataKeys: Set<string>;
  actionIds: Set<string>;
  slotStates: Map<string, Set<string>>;
  files: Map<string, Buffer>;
  thumbnailPath?: string;
};
type Publication = PreparedPackage & {
  id: string;
  revisionOffset: number;
  manifestRevision?: number;
  commands: JournalEntry[];
  receipts: Map<string, { revision: number; command: SubmittedCommand }>;
  journalBytes: number;
  feeds: Map<string, RetainedFeed>;
  feedSequence: number;
  feedBytes: number;
};
type PlainSetInventory = {
  id: string;
  activeTemplateId: string;
  templates: Array<{ id: string; name: string; package: PreparedPackage }>;
};

const publicationRevision = (publication: Publication | null) =>
  publication ? publication.revisionOffset + publication.commands.length : 0;

const defaults = {
  maxPublications: 8,
  maxPackageBytes: 32 * 1024 * 1024,
  maxTotalBytes: 128 * 1024 * 1024,
  maxSubscribers: 32,
  maxCommands: 512,
  maxJournalBytes: 512 * 1024,
  maxFeedBytes: 512 * 1024,
  inputMoveRate: 90,
  inputMoveBurst: 12,
  inputEdgeRate: 120,
  inputEdgeBurst: 24,
};

const studioApiPath = '/api/shared-playout';
const inputBodyLimit = 4096;
const inputReceiptLimit = 256;

class PlayoutError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly revision?: number,
    readonly publicationId?: string | null,
  ) {
    super(message);
  }
}

function sendErrors(error: unknown, _request: Request, response: Response, next: NextFunction) {
  if (response.headersSent) {
    next(error);
    return;
  }
  if (error instanceof PlayoutError) {
    response.status(error.status).json({
      error: error.message,
      revision: error.revision,
      publicationId: error.publicationId,
    });
    return;
  }
  const status = (error as { status?: number } | null)?.status;
  const allowed = status === 413 || status === 415 || status === 400;
  response.status(allowed ? status : 500).json({
    error: allowed ? 'Invalid playout request body or path.' : 'Playout request failed.',
  });
}

function isPackagePath(path: string) {
  return (
    !/[\\%?#\p{Cc}\p{Cs}]/u.test(path) &&
    path.split('/').every((part) => part && part !== '.' && part !== '..')
  );
}

function encodePackagePath(path: string) {
  return path.split('/').map(encodeURIComponent).join('/');
}

function playoutHeaders(_request: Request, response: Response, next: NextFunction) {
  response.set({
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  });
  next();
}

function feedKey(target: FeedTarget) {
  return target.kind === 'graphic' ? 'graphic' : JSON.stringify([target.slotId, target.stateId]);
}

function setRetainedFeed(publication: Publication, key: string, retained?: RetainedFeed) {
  publication.feedBytes -= publication.feeds.get(key)?.bytes ?? 0;
  if (retained) {
    publication.feeds.set(key, retained);
    publication.feedBytes += retained.bytes;
  } else publication.feeds.delete(key);
}

function recordValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value))
    return value as Record<string, unknown>;
}

/**
 * The part of an accepted command that another package of the same session can replay. A lane
 * selection of a state the package no longer has becomes the empty lane, so the lane does not
 * fall back to the state it showed before.
 */
function carriedCommand(target: PreparedPackage, command: Command): Command | undefined {
  if (command.kind === 'play' || command.kind === 'stop') return command;
  const missing = (states: Set<string>, stateId: unknown) =>
    typeof stateId === 'string' && stateId !== '' && !states.has(stateId);
  if (command.kind === 'action') {
    const { actionId, payload } = command;
    if (!target.actionIds.has(actionId)) return undefined;
    if (!actionId.startsWith('transition.') || payload?.slotId === undefined) return command;
    const { slotId } = payload;
    const states = typeof slotId === 'string' ? target.slotStates.get(slotId) : undefined;
    if (!states) return undefined;
    if (!missing(states, payload.stateId)) return command;
    return actionId === 'transition.take'
      ? { kind: 'action', actionId, payload: { slotId, stateId: '' } }
      : undefined;
  }
  const data = Object.fromEntries(
    Object.entries(command.data).filter(([key]) => target.dataKeys.has(key)),
  );
  const slots = recordValue(data.slots);
  if (slots && target.slotStates.size) {
    const lanes = Object.entries(slots).flatMap(([slotId, update]) => {
      const states = target.slotStates.get(slotId);
      if (!states) return [];
      return [[slotId, missing(states, recordValue(update)?.stateId) ? { stateId: '' } : update]];
    });
    if (lanes.length) data.slots = Object.fromEntries(lanes);
    else delete data.slots;
  }
  return Object.keys(data).length ? { kind: 'update', data } : undefined;
}

function carriedFeed(target: PreparedPackage, entry: FeedEntry): FeedEntry | undefined {
  if (entry.target.kind === 'slot')
    return target.actionIds.has('transition.patch') &&
      target.slotStates.get(entry.target.slotId)?.has(entry.target.stateId)
      ? entry
      : undefined;
  const data = Object.fromEntries(
    Object.entries(entry.data).filter(([key]) => target.dataKeys.has(key)),
  );
  return Object.keys(data).length ? { ...entry, data } : undefined;
}

function removeFeedFields(publication: Publication, retained: RetainedFeed, patch: unknown) {
  const fields = recordValue(patch);
  if (!fields) return;
  const { entry } = retained;
  const previousFields = Object.entries(entry.data);
  const remainingFields = previousFields.filter(([field]) => !Object.hasOwn(fields, field));
  if (remainingFields.length === previousFields.length) return;
  const key = feedKey(entry.target);
  if (!remainingFields.length) setRetainedFeed(publication, key);
  else {
    const next = { ...entry, data: Object.fromEntries(remainingFields) };
    setRetainedFeed(publication, key, {
      entry: next,
      bytes: Buffer.byteLength(JSON.stringify(next)),
    });
  }
}

function invalidateFeeds(publication: Publication, command: Command) {
  if (command.kind === 'play') return;
  const slots = command.kind === 'update' ? recordValue(command.data.slots) : undefined;
  for (const [key, retained] of publication.feeds) {
    const { target } = retained.entry;
    if (target.kind === 'graphic') {
      if (command.kind === 'update') removeFeedFields(publication, retained, command.data);
      continue;
    }
    if (command.kind === 'stop') {
      setRetainedFeed(publication, key);
      continue;
    }
    if (command.kind === 'update') {
      const update = recordValue(slots?.[target.slotId]);
      if (!update) continue;
      if (typeof update.stateId === 'string' && update.stateId !== target.stateId)
        setRetainedFeed(publication, key);
      else removeFeedFields(publication, retained, update.data);
      continue;
    }
    const { actionId, payload } = command;
    const matchesSlot = payload?.slotId === target.slotId;
    if (
      (matchesSlot &&
        ['transition.take', 'transition.out', 'transition.clear'].includes(actionId)) ||
      (actionId === 'transition.clear' && payload?.slotId === undefined)
    )
      setRetainedFeed(publication, key);
    else if (
      actionId === 'transition.patch' &&
      matchesSlot &&
      (payload?.stateId === undefined ||
        payload.stateId === '' ||
        payload.stateId === target.stateId)
    )
      removeFeedFields(publication, retained, payload?.data);
  }
}

function inputLimiter(perSecond: number, burst: number) {
  let available = burst;
  let last = performance.now();
  return () => {
    const now = performance.now();
    available = Math.min(burst, available + ((now - last) * perSecond) / 1000);
    last = now;
    if (available < 1) return false;
    available--;
    return true;
  };
}

/**
 * The listener serves one live preview and the immutable packages it references. The stored
 * operator key validates legacy links and keeps paired browsers authorized across restarts.
 */
export function createSharedPlayoutHost(
  host: string,
  assets: Assets,
  limits: Partial<typeof defaults> = {},
  operatorToken = createSharedPlayoutOperatorKey(),
  { requireDockPairing = false }: { requireDockPairing?: boolean } = {},
) {
  const cap = { ...defaults, ...limits };
  const packages = new Map<string, Publication>();
  const subscribers = new Map<Response, { audience: Audience; root: string }>();
  const operatorPath = `/control/${operatorToken}/`;
  const inputReceipts = new Map<string, { sequence: number; fingerprint: string }>();
  const acceptMovement = inputLimiter(cap.inputMoveRate, cap.inputMoveBurst);
  const acceptEdge = inputLimiter(cap.inputEdgeRate, cap.inputEdgeBurst);
  let inputSequence = 0;
  let current: Publication | null = null;
  let plainSet: PlainSetInventory | null = null;
  let mode = { syncViewers: true, syncVersion: 0 };
  const app = express();
  app.disable('x-powered-by');
  app.enable('strict routing');
  function createListener(): Server {
    const server = createServer((request, response) => {
      // A candidate may have bound successfully while the preference write is still pending.
      if (server !== httpServer) {
        response.writeHead(503, { Connection: 'close' }).end();
        return;
      }
      app(request, response);
    });
    return server;
  }
  let httpServer = createListener();

  const origin = () => {
    const address = httpServer.address();
    if (!address || typeof address === 'string')
      throw new PlayoutError(503, 'The shared playout listener is disabled.');
    return new URL(`http://${host.includes(':') ? `[${host}]` : host}:${address.port}`);
  };
  const pairing = createSharedPlayoutPairing(operatorToken, origin);

  const viewerEntryUrl = (): URL => new URL('/preview/', origin());
  const outputEntryUrl = (): URL => new URL('/output/', origin());
  const operatorEntryUrl = (): URL => new URL('/control/', origin());
  const dockEntryUrl = (): URL => new URL('/dock/', origin());
  const entryLinks = () => ({
    viewerUrl: viewerEntryUrl().href,
    outputUrl: outputEntryUrl().href,
    operatorUrl: operatorEntryUrl().href,
    dockUrl: dockEntryUrl().href,
    dockPairingRequired: requireDockPairing,
  });
  const dockTemplates = (audience: Audience, root: string) => {
    if (!plainSet || (audience !== 'studio' && audience !== 'operator')) return {};
    const catalog = plainSet;
    const candidateUrl = (candidate: PreparedPackage, path: string) => {
      const suffix = `${catalog.id}/${candidate.assetToken}/package/${encodePackagePath(path)}`;
      return audience === 'studio'
        ? `${studioApiPath}/catalog/${suffix}`
        : new URL(`${root}catalog/${suffix}`, origin()).href;
    };
    return {
      dockTemplates: {
        id: catalog.id,
        activeTemplateId: catalog.activeTemplateId,
        templates: catalog.templates.map((template) => ({
          id: template.id,
          name: template.name,
          manifestUrl: candidateUrl(template.package, template.package.manifestFileName),
          ...(template.package.thumbnailPath
            ? { thumbnailUrl: candidateUrl(template.package, template.package.thumbnailPath) }
            : {}),
        })),
      },
    };
  };
  const snapshot = (audience: Audience, root = operatorPath) => ({
    publicationId: current?.id ?? null,
    manifestUrl: !current
      ? null
      : audience === 'studio'
        ? current.studioManifestUrl
        : new URL(current.manifestPath, origin()).href,
    canControl: audience === 'operator' || audience === 'studio',
    ...dockTemplates(audience, root),
    ...(current?.manifestRevision !== undefined
      ? { manifestRevision: current.manifestRevision }
      : {}),
    ...mode,
    // Independent viewers get their own controls; the output has none, so it keeps following.
    ...(audience === 'output' ? { syncViewers: true } : {}),
    revision: publicationRevision(current),
    commands: current?.commands ?? [],
    feeds: current
      ? [...current.feeds.values()]
          .map(({ entry }) => entry)
          .sort((a, b) => a.sequence - b.sequence)
      : [],
  });

  const requirePlayoutOrigin =
    (required: boolean): RequestHandler =>
    (request, _response, next) => {
      const source = request.get('origin');
      if ((required || source) && source !== origin().origin)
        throw new PlayoutError(403, 'Invalid playout origin.');
      next();
    };

  function writeToSubscriber(response: Response, message: string) {
    if (response.writableLength > cap.maxJournalBytes + cap.maxFeedBytes) response.destroy();
    else response.write(message);
  }

  function sendSnapshot(response: Response, audience: Audience, root: string) {
    writeToSubscriber(
      response,
      `event: snapshot\ndata: ${JSON.stringify(snapshot(audience, root))}\n\n`,
    );
  }

  function broadcastSnapshot() {
    for (const [subscriber, { audience, root }] of subscribers)
      sendSnapshot(subscriber, audience, root);
  }

  function subscribe(response: Response, audience: Audience, root = operatorPath) {
    if (subscribers.size >= cap.maxSubscribers)
      throw new PlayoutError(503, 'Too many connected previews.');
    response.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
    const keepAlive = setInterval(() => writeToSubscriber(response, ': keepalive\n\n'), 15_000);
    keepAlive.unref();
    response.on('close', () => {
      clearInterval(keepAlive);
      subscribers.delete(response);
    });
    subscribers.set(response, { audience, root });
    sendSnapshot(response, audience, root);
  }

  app.use(playoutHeaders);
  app.use((request, _response, next) => {
    if (request.get('host')?.toLowerCase() !== origin().host)
      throw new PlayoutError(400, 'Use the address in the playout link.');
    next();
  });

  const allowView: RequestHandler = (_request, _response, next) => next();
  const operatorRoutes = [
    { path: '/control', root: '/control/', access: 'fixed' },
    { path: '/dock', root: '/dock/', access: 'fixed' },
    { path: '/control/:token', root: operatorPath, access: 'legacy' },
  ] as const;
  type OperatorRoute = (typeof operatorRoutes)[number];

  function operatorAccess(request: Request, route: OperatorRoute) {
    if (route.access === 'legacy') return request.params.token === operatorToken ? 'legacy' : null;
    if (pairing.hasPairedBrowser(request)) return 'paired';
    if (route.path !== '/dock' || requireDockPairing) return null;

    // A browser connecting directly through this machine's LAN address uses that address
    // at both endpoints. Forwarding headers can signal a proxy, never authorize a client.
    const forwarded = Object.keys(request.headers).some(
      (name) => name === 'forwarded' || name === 'x-real-ip' || name.startsWith('x-forwarded-'),
    );
    const { localAddress, remoteAddress } = request.socket;
    const bound = httpServer.address();
    const sameHost =
      !forwarded &&
      remoteAddress !== undefined &&
      isIP(remoteAddress) !== 0 &&
      remoteAddress === localAddress &&
      typeof bound === 'object' &&
      bound?.address === localAddress;
    return sameHost ? 'local' : null;
  }

  const operatorGuard =
    (route: OperatorRoute): RequestHandler =>
    (request, _response, next) => {
      if (!operatorAccess(request, route)) {
        if (route.access === 'legacy') throw new PlayoutError(404, 'Unknown playout link.');
        throw new PlayoutError(401, 'Pair this browser in Studio to control playout.');
      }
      next();
    };

  function mountView(
    view:
      { path: string; audience: 'viewer' | 'output' } | (OperatorRoute & { audience: 'operator' }),
  ) {
    const { path, audience } = view;
    const root = audience === 'operator' ? view.root : `${path}/`;
    const authorize = audience === 'operator' ? operatorGuard(view) : allowView;
    const fixedOperator = audience === 'operator' && view.access === 'fixed';
    const authorizePage = fixedOperator ? allowView : authorize;
    app.get(path, authorizePage, (_request, response) => {
      response.redirect(307, root);
    });
    app.get(`${path}/`, authorizePage, (request, response) => {
      const access = fixedOperator ? operatorAccess(request, view) : null;
      if (access === 'local') response.set('Content-Security-Policy', "frame-ancestors 'self'");
      const page = fixedOperator && !access ? 'shared-playout-pair.html' : 'shared-playout.html';
      response.type('html').send(assets.get(page));
    });
    for (const name of SHARED_PLAYOUT_ASSET_FILES) {
      if (name.endsWith('.html')) continue;
      app.get(`${path}/${name}`, authorize, (_request, response) => {
        response.type(extname(name)).send(assets.get(name));
      });
    }
    app.get(`${path}/state`, authorize, (_request, response) => {
      response.json(snapshot(audience, root));
    });
    app.get(`${path}/events`, authorize, (_request, response) => {
      subscribe(response, audience, root);
    });
  }
  mountView({ path: '/preview', audience: 'viewer' });
  mountView({ path: '/output', audience: 'output' });
  for (const route of operatorRoutes) mountView({ ...route, audience: 'operator' });

  function servePackageContents(
    request: Request,
    response: Response,
    publication: PreparedPackage | undefined,
  ) {
    const path = Array.isArray(request.params.path)
      ? request.params.path.join('/')
      : request.params.path;
    if (!publication || typeof path !== 'string' || !isPackagePath(path))
      throw new PlayoutError(404, 'Package file not found.');
    const file = publication.files.get(path);
    if (!file) throw new PlayoutError(404, 'Package file not found.');
    response.type(extname(path) || 'application/octet-stream').set('Accept-Ranges', 'bytes');
    // A partial response needs a matching validator for If-Range; otherwise send the full file.
    const range =
      request.method === 'GET' &&
      !request.get('If-Range') &&
      /^bytes=(\d*)-(\d*)$/i.exec(request.get('Range') ?? '');
    if (range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0, file.length - Number(range[2]));
      const end =
        range[1] && range[2] ? Math.min(Number(range[2]), file.length - 1) : file.length - 1;
      if (start > end || start >= file.length) {
        response.status(416).set('Content-Range', `bytes */${file.length}`).end();
        return;
      }
      response
        .status(206)
        .set('Content-Range', `bytes ${start}-${end}/${file.length}`)
        .send(file.subarray(start, end + 1));
      return;
    }
    response.send(file);
  }
  function servePackage(request: Request, response: Response) {
    const token = request.params.token;
    servePackageContents(
      request,
      response,
      typeof token === 'string' ? packages.get(token) : undefined,
    );
  }
  function serveDockCandidate(request: Request, response: Response) {
    const catalog = plainSet;
    const candidate =
      catalog && catalog.id === request.params.catalogId
        ? catalog.templates.find(
            (template) => template.package.assetToken === request.params.candidateToken,
          )?.package
        : undefined;
    servePackageContents(request, response, candidate);
  }
  app.get('/s/:token/package/*path', servePackage);
  app.post(
    ['/preview', '/output'].flatMap((path) =>
      ['command', 'mode', 'input', 'take-template'].map((action) => `${path}/${action}`),
    ),
    () => {
      throw new PlayoutError(403, 'This link is view-only.');
    },
  );

  const pairingCodeBody = z.strictObject({ code: z.string().regex(/^\d{8}$/) });
  app.post(
    ['/control/pair', '/dock/pair'],
    requirePlayoutOrigin(true),
    express.json({ limit: 128 }),
    (request, response) => {
      const body = pairingCodeBody.safeParse(request.body);
      if (!body.success) throw new PlayoutError(400, 'Enter the eight-digit pairing code.');
      if (!pairing.redeemCode(body.data.code, response))
        throw new PlayoutError(
          403,
          'Pairing code is invalid or expired. Get a new code in Studio.',
        );
      response.status(204).end();
    },
  );

  function mountOperatorActions(route: OperatorRoute) {
    const { path, access } = route;
    const authorize = operatorGuard(route);
    const validateOrigin = requirePlayoutOrigin(access === 'fixed');
    app.get(
      `${path}/catalog/:catalogId/:candidateToken/package/*path`,
      authorize,
      serveDockCandidate,
    );
    const operatorBody = (limit: number) => [
      authorize,
      validateOrigin,
      express.json({ limit }),
      // A local Dock can lose access while its request body is arriving.
      ...(path === '/dock' ? [authorize] : []),
    ];
    app.post(`${path}/command`, operatorBody(MAX_PLAYOUT_REQUEST_BYTES), handleCommand);
    app.post(`${path}/mode`, operatorBody(256), handleMode);
    app.post(`${path}/input`, operatorBody(inputBodyLimit), handleInput);
    app.post(`${path}/take-template`, operatorBody(MAX_PLAYOUT_REQUEST_BYTES), handleTakeTemplate);
  }
  for (const route of operatorRoutes) mountOperatorActions(route);
  app.use(sendErrors);

  function handleMode(request: Request, response: Response) {
    const parsed = modeSchema.safeParse(request.body);
    if (!parsed.success) throw new PlayoutError(400, 'Invalid playout mode.');
    const { syncViewers } = parsed.data;
    if (syncViewers !== mode.syncViewers) {
      mode = { syncViewers, syncVersion: mode.syncVersion + 1 };
      inputReceipts.clear();
      broadcastSnapshot();
    }
    response.json(mode);
  }

  function requirePublication(publicationId: string) {
    const publication = current;
    if (!publication || publication.id !== publicationId)
      throw new PlayoutError(
        409,
        'The published graphic changed.',
        publicationRevision(publication),
        publication?.id ?? null,
      );
    return publication;
  }

  function handleInput(request: Request, response: Response) {
    const parsed = inputRequest.safeParse(request.body);
    if (!parsed.success) throw new PlayoutError(400, 'Invalid shared graphic input.');
    const { publicationId, requestId, clientId, syncVersion, input } = parsed.data;
    const publication = requirePublication(publicationId);
    if (!mode.syncViewers || mode.syncVersion !== syncVersion)
      throw new PlayoutError(
        409,
        'Viewer sync mode changed or is disabled.',
        publicationRevision(publication),
        publication.id,
      );

    const receiptKey = JSON.stringify([clientId, requestId]);
    const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('base64url');
    const previous = inputReceipts.get(receiptKey);
    if (previous) {
      if (previous.fingerprint !== fingerprint)
        throw new PlayoutError(409, 'This input request ID was already used for different input.');
      response.json({ sequence: previous.sequence, syncVersion });
      return;
    }

    const accept = input.type === 'pointer-move' ? acceptMovement : acceptEdge;
    if (!accept()) throw new PlayoutError(429, 'Too many shared input events.');
    const sequence = ++inputSequence;
    if (inputReceipts.size >= inputReceiptLimit)
      inputReceipts.delete(inputReceipts.keys().next().value!);
    inputReceipts.set(receiptKey, { sequence, fingerprint });
    const event = JSON.stringify({ publicationId, sequence, syncVersion, clientId, input });
    for (const subscriber of subscribers.keys())
      writeToSubscriber(subscriber, `event: input\ndata: ${event}\n\n`);
    response.json({ sequence, syncVersion });
  }

  function handleFeed(request: Request, response: Response) {
    const parsed = feedSchema.safeParse(request.body);
    if (!parsed.success) throw new PlayoutError(400, 'Invalid playout feed.');
    const { publicationId, manifestRevision, target, data } = parsed.data;
    const publication = requirePublication(publicationId);
    if (manifestRevision !== undefined && manifestRevision !== (publication.manifestRevision ?? 1))
      throw new PlayoutError(
        409,
        'The on-air template changed.',
        publicationRevision(publication),
        publication.id,
      );
    const allowed =
      target.kind === 'graphic'
        ? Object.keys(data).every((field) => publication.dataKeys.has(field))
        : publication.actionIds.has('transition.patch') &&
          publication.slotStates.get(target.slotId)?.has(target.stateId);
    if (!allowed)
      throw new PlayoutError(400, 'The published graphic does not expose that feed target.');
    if (!Object.keys(data).length) {
      response.json({ sequence: publication.feedSequence });
      return;
    }

    const key = feedKey(target);
    const previous = publication.feeds.get(key);
    const sequence = publication.feedSequence + 1;
    const entry = { publicationId, sequence, target, data };
    const retained = { ...entry, data: { ...previous?.entry.data, ...data } };
    const bytes = Buffer.byteLength(JSON.stringify(retained));
    if (
      publication.feedBytes - (previous?.bytes ?? 0) + bytes > cap.maxFeedBytes ||
      !commandData.safeParse(retained.data).success
    )
      throw new PlayoutError(413, 'Shared playout feed storage limit reached.');

    setRetainedFeed(publication, key, { entry: retained, bytes });
    publication.feedSequence = sequence;
    const event = JSON.stringify(entry);
    for (const subscriber of subscribers.keys())
      writeToSubscriber(subscriber, `event: feed\ndata: ${event}\n\n`);
    response.json({ sequence });
  }

  function handleCommand(request: Request, response: Response) {
    const parsed = requestSchema.safeParse(request.body);
    if (!parsed.success) throw new PlayoutError(400, 'Invalid playout command.');
    const { publicationId, command, expectedRevision, requestId } = parsed.data;
    const publication = requirePublication(publicationId);
    const revision = publicationRevision(publication);
    const previous = publication.receipts.get(requestId);
    if (previous) {
      if (JSON.stringify(previous.command) !== JSON.stringify(command))
        throw new PlayoutError(
          409,
          'This request ID was already used for a different command.',
          revision,
        );
      response.json({ revision: previous.revision });
      return;
    }
    if (expectedRevision !== revision)
      throw new PlayoutError(409, 'Playout revision changed.', revision);
    if (
      ((command.kind === 'update' || command.kind === 'take') &&
        Object.keys(command.data).some((key) => !publication.dataKeys.has(key))) ||
      (command.kind === 'action' && !publication.actionIds.has(command.actionId))
    )
      throw new PlayoutError(400, 'The published graphic does not expose that field or action.');

    const commands: Command[] = [];
    if (command.kind === 'take') {
      if (plainSet || (publication.slotStates.size && publication.actionIds.has('transition.take')))
        throw new PlayoutError(400, 'Use the template or lane Take for a template set.');
      if (publication.stepCount !== undefined && command.goto >= publication.stepCount)
        throw new PlayoutError(400, 'The published graphic does not expose that step.');
      if (Object.keys(command.data).length) commands.push({ kind: 'update', data: command.data });
      commands.push({ kind: 'play', goto: command.goto });
    } else commands.push(command);

    // Check the entire request before mutating the journal, feeds or receipts.
    const lastRevision = revision + commands.length;
    const entries = commands.map((command, index) => ({ revision: revision + index + 1, command }));
    const bytes = entries.reduce(
      (total, entry) => total + Buffer.byteLength(JSON.stringify(entry)),
      0,
    );
    if (
      !Number.isSafeInteger(lastRevision) ||
      publication.commands.length + entries.length > cap.maxCommands ||
      publication.journalBytes + bytes > cap.maxJournalBytes
    )
      throw new PlayoutError(
        409,
        'Playout journal is full. Publish a new session to continue.',
        revision,
      );

    publication.commands.push(...entries);
    publication.receipts.set(requestId, { revision: lastRevision, command });
    publication.journalBytes += bytes;
    for (const entry of entries) invalidateFeeds(publication, entry.command);
    for (const entry of entries) {
      const event = JSON.stringify({ publicationId, ...entry });
      for (const subscriber of subscribers.keys())
        writeToSubscriber(subscriber, `event: command\ndata: ${event}\n\n`);
    }
    response.json({ revision: lastRevision });
  }

  function storedPackages(
    inventory: PlainSetInventory | null,
    publicPackages = packages,
  ): PreparedPackage[] {
    return [
      ...new Map([
        ...[...publicPackages.values()].map((entry) => [entry.assetToken, entry] as const),
        ...(inventory?.templates ?? []).map(
          (entry) => [entry.package.assetToken, entry.package] as const,
        ),
      ]).values(),
    ];
  }

  function storageBytes(entries: readonly PreparedPackage[]): number {
    const seen = new Set<Buffer>();
    let bytes = 0;
    for (const entry of entries)
      for (const [path, file] of entry.files) {
        bytes += Buffer.byteLength(path);
        if (!seen.has(file)) {
          seen.add(file);
          bytes += file.byteLength;
        }
      }
    return bytes;
  }

  function packagePool(): Map<string, Buffer> {
    const pool = new Map<string, Buffer>();
    for (const entry of storedPackages(plainSet))
      for (const file of entry.files.values())
        pool.set(createHash('sha256').update(file).digest('base64url'), file);
    return pool;
  }

  function preparePackage(
    input: z.infer<typeof publishSchema>,
    pool: Map<string, Buffer>,
    originalManifest: unknown = input.manifest,
  ): PreparedPackage {
    const { manifestFileName, manifest, mainJs, resources } = input;
    if (
      !manifestFileName.endsWith('.ograf.json') ||
      manifestFileName.includes('/') ||
      !mainJs.trim() ||
      !validateManifest(originalManifest).valid
    )
      throw new PlayoutError(400, 'Invalid OGraf manifest or entry point.');

    const files = new Map<string, Buffer>();
    let bytes = 0;
    const addFile = (path: string, data: string, base64 = false) => {
      if (!isPackagePath(path) || files.has(path))
        throw new PlayoutError(400, 'Package contains an unsafe or duplicate path.');
      const count = Buffer.byteLength(path) + Buffer.byteLength(data, base64 ? 'base64' : 'utf8');
      if (bytes + count > cap.maxPackageBytes || bytes + count > cap.maxTotalBytes)
        throw new PlayoutError(413, 'Shared playout package storage limit reached.');
      let buffer: Buffer = Buffer.from(data, base64 ? 'base64' : 'utf8');
      if (base64 && buffer.toString('base64') !== data)
        throw new PlayoutError(400, 'Package contains invalid base64 data.');
      const digest = createHash('sha256').update(buffer).digest('base64url');
      const shared = pool.get(digest);
      if (shared?.equals(buffer)) buffer = shared;
      else pool.set(digest, buffer);
      bytes += count;
      files.set(path, buffer);
    };
    // Match the existing ZIP export's manifest serialization and keep the published files intact.
    addFile(manifestFileName, JSON.stringify(originalManifest, null, 2));
    addFile('main.js', mainJs);
    for (const resource of resources) addFile(resource.path, resource.data, resource.base64);

    const assetToken = randomBytes(24).toString('base64url');
    const manifestPath = encodePackagePath(manifestFileName);
    const slots = slotControlSchema.safeParse(manifest.schema?.properties?.slots);
    const thumbnails = (originalManifest as Record<string, unknown>).thumbnails;
    const thumbnail = Array.isArray(thumbnails) ? thumbnails[0] : undefined;
    const thumbnailPath =
      thumbnail &&
      typeof thumbnail === 'object' &&
      typeof thumbnail.file === 'string' &&
      isPackagePath(thumbnail.file) &&
      files.has(thumbnail.file)
        ? thumbnail.file
        : undefined;
    return {
      assetToken,
      manifestFileName,
      manifestPath: `/s/${assetToken}/package/${manifestPath}`,
      studioManifestUrl: `${studioApiPath}/packages/${assetToken}/${manifestPath}`,
      bytes,
      stepCount: typeof manifest.stepCount === 'number' ? manifest.stepCount : undefined,
      dataKeys: new Set(Object.keys(manifest.schema?.properties ?? {})),
      actionIds: new Set(manifest.customActions?.map(({ id }) => id)),
      slotStates: new Map(
        Object.entries(slots.data?.properties ?? {}).map(([slotId, slot]) => [
          slotId,
          new Set(slot.properties.stateId.enum),
        ]),
      ),
      files,
      ...(thumbnailPath ? { thumbnailPath } : {}),
    };
  }

  function samePackage(left: PreparedPackage, right: PreparedPackage): boolean {
    return (
      left.bytes === right.bytes &&
      left.manifestFileName === right.manifestFileName &&
      left.files.size === right.files.size &&
      [...left.files].every(([path, file]) => right.files.get(path)?.equals(file))
    );
  }

  function makePublication(
    candidate: PreparedPackage,
    id: string = randomUUID(),
    revisionOffset = 0,
    data?: Record<string, unknown>,
    inventory = false,
  ): Publication {
    const commands: Command[] = [
      ...(data && Object.keys(data).length ? [{ kind: 'update' as const, data }] : []),
      { kind: 'play', delta: 1 },
    ];
    const entries = commands.map((command, index) => ({
      revision: revisionOffset + index + 1,
      command,
    }));
    const journalBytes = entries.reduce(
      (bytes, entry) => bytes + Buffer.byteLength(JSON.stringify(entry)),
      0,
    );
    if (
      cap.maxPublications < 1 ||
      commands.length > cap.maxCommands ||
      journalBytes > cap.maxJournalBytes ||
      !Number.isSafeInteger(revisionOffset + commands.length)
    )
      throw new PlayoutError(409, 'Shared playout publication limit reached.');
    return {
      ...candidate,
      id,
      revisionOffset,
      ...(inventory ? { manifestRevision: revisionOffset + 1 } : {}),
      commands: entries,
      receipts: new Map(),
      journalBytes,
      feeds: new Map(),
      feedSequence: 0,
      feedBytes: 0,
    };
  }

  /**
   * Moves Program to another package of the same session without a Take. Clients replay the
   * carried commands and live data without animation, so Program keeps its state.
   */
  function replacePackage(previous: Publication, candidate: PreparedPackage): Publication {
    const revisionOffset = publicationRevision(previous);
    const commands = previous.commands
      .flatMap(({ command }) => carriedCommand(candidate, command) ?? [])
      .map((command, index) => ({ revision: revisionOffset + index + 1, command }));
    if (!Number.isSafeInteger(revisionOffset + commands.length))
      throw new PlayoutError(409, 'Shared playout publication limit reached.');
    const publication: Publication = {
      ...candidate,
      id: previous.id,
      revisionOffset,
      manifestRevision: revisionOffset + 1,
      commands,
      receipts: new Map(),
      journalBytes: commands.reduce(
        (bytes, entry) => bytes + Buffer.byteLength(JSON.stringify(entry)),
        0,
      ),
      feeds: new Map(),
      feedSequence: previous.feedSequence,
      feedBytes: 0,
    };
    for (const [key, { entry }] of previous.feeds) {
      const carried = carriedFeed(candidate, entry);
      if (carried)
        setRetainedFeed(publication, key, {
          entry: carried,
          bytes: Buffer.byteLength(JSON.stringify(carried)),
        });
    }
    return publication;
  }

  function commitPublication(publication: Publication, inventory: PlainSetInventory | null): void {
    const retained = new Map(packages);
    retained.delete(publication.assetToken);
    retained.set(publication.assetToken, publication);
    // Public history is bounded independently of the current private candidate catalog.
    while (
      retained.size > cap.maxPublications ||
      storageBytes(storedPackages(inventory, retained)) > cap.maxTotalBytes
    ) {
      const oldest = [...retained.keys()].find((token) => token !== publication.assetToken);
      if (!oldest) throw new PlayoutError(413, 'Shared playout package storage limit reached.');
      retained.delete(oldest);
    }
    const previous = current;
    packages.clear();
    for (const [token, entry] of retained) packages.set(token, entry);
    plainSet = inventory;
    // A catalog update can leave Program on the same publication; its session state then stands.
    if (previous !== publication) {
      if (previous) {
        previous.feeds.clear();
        previous.feedBytes = 0;
      }
      inputReceipts.clear();
      inputSequence = 0;
      if (previous?.id === publication.id) mode = { ...mode, syncVersion: mode.syncVersion + 1 };
      current = publication;
    }
    broadcastSnapshot();
  }

  function publish(input: unknown) {
    const parsedSet = plainSetPublishSchema.safeParse(input);
    if (parsedSet.success) {
      const { templates, activeTemplateId } = parsedSet.data.plainSet;
      const program = current?.id === parsedSet.data.replaces ? current : null;
      if (
        new Set(templates.map((entry) => entry.id)).size !== templates.length ||
        !templates.some((entry) => entry.id === activeTemplateId)
      )
        throw new PlayoutError(
          400,
          'The plain template set has duplicate IDs or no active template.',
        );
      if (templates.reduce((count, entry) => count + entry.resources.length, 0) > 1024)
        throw new PlayoutError(
          413,
          'The plain template set exceeds the publication resource limit.',
        );
      const pool = packagePool();
      const prepared = templates.map(({ id, name, ...entry }, index) => {
        const original = (input as { plainSet: { templates: Array<{ manifest: unknown }> } })
          .plainSet.templates[index]!;
        const candidate = preparePackage(entry, pool, original.manifest);
        const previous = plainSet?.templates.find((template) => template.id === id)?.package;
        return {
          id,
          name,
          package: previous && samePackage(previous, candidate) ? previous : candidate,
        };
      });
      if (storageBytes(prepared.map((entry) => entry.package)) > cap.maxPackageBytes)
        throw new PlayoutError(
          413,
          'The plain template set exceeds the publication package size limit.',
        );
      if (
        plainSet &&
        current &&
        plainSet.templates.length === prepared.length &&
        prepared.every((entry, index) => {
          const previous = plainSet!.templates[index]!;
          return (
            previous.id === entry.id &&
            previous.name === entry.name &&
            samePackage(previous.package, entry.package)
          );
        })
      )
        return { publicationId: current.id, ...entryLinks() };
      // An update keeps the template that is on Program, also after the set stops listing it.
      const programTemplateId = (program && plainSet?.activeTemplateId) || activeTemplateId;
      const inventory: PlainSetInventory = {
        id: randomUUID(),
        activeTemplateId: programTemplateId,
        templates: prepared,
      };
      const active = prepared.find((entry) => entry.id === programTemplateId)?.package;
      const publication = !program
        ? makePublication(active!, undefined, 0, undefined, true)
        : !active || active.assetToken === program.assetToken
          ? program
          : replacePackage(program, active);
      commitPublication(publication, inventory);
      return { publicationId: publication.id, ...entryLinks() };
    }
    const parsed = packagePublishSchema.safeParse(input);
    if (!parsed.success)
      throw new PlayoutError(
        400,
        'Expected a published real-time OGraf package or plain template set.',
      );
    const candidate = preparePackage(
      parsed.data,
      packagePool(),
      (input as { manifest: unknown }).manifest,
    );
    if (!plainSet && current && samePackage(current, candidate))
      return { publicationId: current.id, ...entryLinks() };
    const publication =
      current && current.id === parsed.data.replaces
        ? replacePackage(current, candidate)
        : makePublication(candidate);
    commitPublication(publication, null);
    return { publicationId: publication.id, ...entryLinks() };
  }

  function handleTakeTemplate(request: Request, response: Response) {
    const parsed = takeTemplateSchema.safeParse(request.body);
    if (!parsed.success) throw new PlayoutError(400, 'Invalid template Take request.');
    const { publicationId, expectedRevision, templateId, data } = parsed.data;
    const previous = requirePublication(publicationId);
    if (expectedRevision !== publicationRevision(previous))
      throw new PlayoutError(
        409,
        'Playout revision changed.',
        publicationRevision(previous),
        previous.id,
      );
    const template = plainSet?.templates.find((entry) => entry.id === templateId);
    if (!plainSet || !template)
      throw new PlayoutError(404, 'Template is not in the published plain set.');
    if (data && Object.keys(data).some((key) => !template.package.dataKeys.has(key)))
      throw new PlayoutError(400, 'The selected template does not expose that data field.');
    const publication = makePublication(
      template.package,
      previous.id,
      publicationRevision(previous),
      data,
      true,
    );
    commitPublication(publication, { ...plainSet, activeTemplateId: templateId });
    response.json({ publicationId: publication.id, revision: publicationRevision(publication) });
  }

  function disconnectClients() {
    for (const response of subscribers.keys()) response.destroy();
  }

  function stopListener(server: Server) {
    // Bun's close() detaches the listener before closeAllConnections() can stop active sockets.
    server.closeAllConnections();
    if (server.listening) server.close();
  }

  async function reconfigure(
    next: { host: string; port: number; requireDockPairing: boolean },
    beforeCommit: () => Promise<void>,
  ) {
    const address = httpServer.address();
    if (
      address &&
      typeof address !== 'string' &&
      host === next.host &&
      address.port === next.port
    ) {
      await beforeCommit();
      requireDockPairing = next.requireDockPairing;
      if (requireDockPairing) {
        for (const [response, { root }] of subscribers) {
          if (root === '/dock/' && !pairing.hasPairedBrowser(response.req)) {
            subscribers.delete(response);
            response.end();
          }
        }
      }
      return;
    }

    const candidate = createListener();
    try {
      await new Promise<void>((resolve, reject) => {
        candidate.once('error', reject);
        candidate.listen(next.port, next.host, () => {
          candidate.off('error', reject);
          resolve();
        });
      });
      await beforeCommit();
    } catch (error) {
      stopListener(candidate);
      throw error;
    }

    const previous = httpServer;
    httpServer = candidate;
    host = next.host;
    requireDockPairing = next.requireDockPairing;
    pairing.invalidateCode();
    for (const [response, { audience }] of subscribers) {
      if (audience === 'studio') continue;
      subscribers.delete(response);
      response.end();
    }
    stopListener(previous);
  }

  return {
    get httpServer() {
      return httpServer;
    },
    reconfigure,
    publish,
    disconnectClients,
    origin,
    viewerEntryUrl,
    outputEntryUrl,
    operatorEntryUrl,
    entryLinks,
    issuePairingCode: pairing.issueCode,
    readStudioState: () => snapshot('studio'),
    subscribeStudio: (response: Response) => subscribe(response, 'studio'),
    servePackage,
    serveDockCandidate,
    handleTakeTemplate,
    handleCommand,
    handleFeed,
    handleInput,
    handleMode,
  };
}

export type SharedPlayoutHost = ReturnType<typeof createSharedPlayoutHost>;

/** Install on the loopback authoring host only. */
export function installSharedPlayoutPublishing(app: Express, host?: SharedPlayoutHost): void {
  const router = express.Router();
  router.use(playoutHeaders);
  router.use((request, _response, next) => {
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? ''))
      throw new PlayoutError(403, 'Studio playout control requires a loopback connection.');
    next();
  });
  function activeHost(): SharedPlayoutHost {
    if (!host?.httpServer.listening) throw new PlayoutError(503, 'Shared playout is disabled.');
    return host;
  }
  function requireAuthoringOrigin(request: Request, _response: Response, next: NextFunction) {
    activeHost();
    const origin = request.get('origin');
    if (origin && origin !== `http://${request.get('host')}`)
      throw new PlayoutError(403, 'Invalid authoring origin.');
    next();
  }
  router.get('/status', (_request, response) => {
    if (!host?.httpServer.listening) return response.json({ enabled: false });
    response.json({ enabled: true, ...host.entryLinks() });
  });
  router.get('/state', (_request, response) => {
    response.json(activeHost().readStudioState());
  });
  router.post('/pairing-code', requireAuthoringOrigin, (request, response) => {
    if (request.get('origin') !== `http://${request.get('host')}`)
      throw new PlayoutError(403, 'Invalid authoring origin.');
    response.json(activeHost().issuePairingCode());
  });
  router.get('/events', (_request, response) => {
    activeHost().subscribeStudio(response);
  });
  router.get('/packages/:token/*path', (request, response) => {
    activeHost().servePackage(request, response);
  });
  router.get('/catalog/:catalogId/:candidateToken/package/*path', (request, response) => {
    activeHost().serveDockCandidate(request, response);
  });
  router.post(
    '/command',
    requireAuthoringOrigin,
    express.json({ limit: MAX_PLAYOUT_REQUEST_BYTES }),
    (request, response) => {
      activeHost().handleCommand(request, response);
    },
  );
  router.post(
    '/mode',
    requireAuthoringOrigin,
    express.json({ limit: 256 }),
    (request, response) => {
      activeHost().handleMode(request, response);
    },
  );
  router.post(
    '/take-template',
    requireAuthoringOrigin,
    express.json({ limit: MAX_PLAYOUT_REQUEST_BYTES }),
    (request, response) => {
      activeHost().handleTakeTemplate(request, response);
    },
  );
  router.post(
    '/feed',
    requireAuthoringOrigin,
    express.json({ limit: MAX_PLAYOUT_REQUEST_BYTES }),
    (request, response) => {
      activeHost().handleFeed(request, response);
    },
  );
  router.post(
    '/input',
    requireAuthoringOrigin,
    express.json({ limit: inputBodyLimit }),
    (request, response) => {
      activeHost().handleInput(request, response);
    },
  );
  router.post(
    '/publish',
    requireAuthoringOrigin,
    express.json({ limit: MAX_PUBLISH_BODY_BYTES }),
    (request, response) => {
      response.status(201).json(activeHost().publish(request.body));
    },
  );
  router.use(sendErrors);
  app.use(studioApiPath, router);
}
