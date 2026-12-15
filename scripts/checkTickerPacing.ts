/**
 * Plays a native ticker in headless Chrome and checks every frame of its crawl.
 *
 *   npm run ticker:pacing                         both checks
 *   npm run ticker:pacing -- --positions-only     skip the verdict on lost frames
 *
 * Positions: from one frame to the next the track moves by its speed times the frame time, also
 * where the track is laid out again, where content is updated and where the speed changes. This
 * holds on any machine, however slow.
 *
 * Lost frames: Chrome's own count of frames in which nothing new reached the screen. Any machine
 * loses a frame now and then, and a ticker's fault comes back where a machine's does not: a case
 * that lost frames runs a second time and fails when it loses frames again. This verdict needs a
 * GPU, so a machine without one passes --positions-only.
 */
import { createReadStream } from 'node:fs';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { AuthoringSession } from '../packages/authoring-core/src/session';
import { compileDescriptor } from '../packages/codegen/src/compileDescriptor';
import { createProject } from '../packages/scene-model/src/index';
import { Chrome } from './lib/chromeCdp.mjs';

/** The runtime lays the track out again each time it has travelled this far. */
const REBASE_PIXELS = 4096;
/** A frame's position may differ from its pace by this much: timestamps are rounded. */
const TOLERANCE_PIXELS = 0.3;
const SECONDS = 8;
const positionsOnly = process.argv.includes('--positions-only');

interface Case {
  name: string;
  policy: 'next-appearance' | 'immediate';
  direction: 'left' | 'right';
  /** The crawl alternates between these speeds; one speed is a steady crawl. */
  speeds: number[];
  /** Milliseconds between speed changes or headline updates; 0 for none. */
  changeEvery: number;
  change: 'none' | 'speed' | 'headline';
}

// 600 px/s lays the track out again after 6.8 s, so every case crosses that point.
const cases: Case[] = [
  {
    name: 'steady',
    policy: 'next-appearance',
    direction: 'left',
    speeds: [600],
    changeEvery: 0,
    change: 'none',
  },
  {
    name: 'steady, left to right',
    policy: 'next-appearance',
    direction: 'right',
    speeds: [600],
    changeEvery: 0,
    change: 'none',
  },
  {
    name: 'headline updates, next appearance',
    policy: 'next-appearance',
    direction: 'left',
    speeds: [600],
    changeEvery: 1500,
    change: 'headline',
  },
  {
    name: 'headline updates, immediate',
    policy: 'immediate',
    direction: 'left',
    speeds: [600],
    changeEvery: 1500,
    change: 'headline',
  },
  {
    name: 'speed changes, next appearance',
    policy: 'next-appearance',
    direction: 'left',
    speeds: [600, 300],
    changeEvery: 1200,
    change: 'speed',
  },
  {
    name: 'speed changes, immediate',
    policy: 'immediate',
    direction: 'left',
    speeds: [600, 300],
    changeEvery: 1200,
    change: 'speed',
  },
];

function tickerDescriptor() {
  const session = new AuthoringSession(createProject(), 'ticker-pacing');
  const apply = (operations: unknown[]) =>
    session.apply({ expectedRevision: session.revision, operations: operations as never });
  const composition = () => session.snapshot().project.compositions[0]!;
  apply([
    {
      type: 'set_composition',
      width: 1920,
      height: 1080,
      frameRate: 50,
      backgroundColor: '#10202c',
    },
    {
      type: 'add_layer',
      name: 'Crawl',
      kind: 'ticker',
      // Headless Chrome reports every frame as lost for content near the bottom of its window.
      transform: { x: 160, y: 500, width: 1600, height: 80 },
      element: { speedPixelsPerSecond: 600 },
    },
    {
      type: 'add_data_field',
      fieldType: 'number',
      key: 'speed',
      label: 'Speed',
      defaultValue: 600,
    },
    {
      type: 'add_data_field',
      fieldType: 'text',
      key: 'policy',
      label: 'Apply updates',
      defaultValue: 'next-appearance',
    },
    {
      type: 'add_data_field',
      fieldType: 'text',
      key: 'direction',
      label: 'Direction',
      defaultValue: 'left',
    },
    {
      type: 'add_data_field',
      fieldType: 'text',
      key: 'headline',
      label: 'Headline',
      defaultValue: 'Councils agree new flood defences',
    },
  ]);
  const layer = composition().layers.find((candidate) => candidate.element.type === 'ticker')!;
  if (layer.element.type !== 'ticker') throw new Error('The ticker layer was not created.');
  const field = (key: string) => composition().dataFields.find((entry) => entry.key === key)!.id;
  apply([
    {
      type: 'set_layer_bindings',
      layerId: layer.id,
      bindings: [
        { fieldId: field('speed'), targetProperty: 'speedPixelsPerSecond' },
        { fieldId: field('policy'), targetProperty: 'updatePolicy' },
        { fieldId: field('direction'), targetProperty: 'direction' },
        {
          fieldId: field('headline'),
          targetProperty: `items.${layer.element.items[0]!.id}.content`,
        },
      ],
    },
  ]);
  return compileDescriptor(composition());
}

const page = `<!doctype html>
<meta charset="utf-8" />
<style>html, body { margin: 0; background: #10202c; overflow: hidden; }</style>
<script type="module">
  import { GraphicElement } from './graphic-runtime.js';
  const descriptor = await (await fetch('./descriptor.json')).json();
  class Probe extends GraphicElement {
    static descriptor = descriptor;
  }
  customElements.define('ticker-pacing-probe', Probe);
  window.graphic = document.body.appendChild(new Probe());
</script>`;

/** Runs in the page: records the track's position in every frame the page draws. */
const sampler = `(() => {
  window.samples = [];
  window.sampling = false;
  let track = null;
  const find = (root) => {
    for (const node of root.querySelectorAll('*')) {
      if (node.dataset && node.dataset.ografTickerTrack === 'true') return node;
      const inside = node.shadowRoot && find(node.shadowRoot);
      if (inside) return inside;
    }
    return null;
  };
  const frame = (time) => {
    if (window.sampling) {
      track ??= find(document);
      const matrix = track ? getComputedStyle(track).transform : 'none';
      const parts = matrix === 'none' ? [] : matrix.slice(matrix.indexOf('(') + 1, -1).split(',');
      const run = track ? track.getAnimations()[0] : undefined;
      window.samples.push({
        time,
        x: parts.length ? parseFloat(parts[matrix.startsWith('matrix3d') ? 12 : 4]) : 0,
        running: Boolean(run),
        started: Boolean(run) && run.startTime !== null && !run.pending,
      });
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})();`;

interface Sample {
  time: number;
  x: number;
  running: boolean;
  started: boolean;
}
interface TraceEvent {
  name: string;
  pid: number;
  args?: { data?: { hasPartialUpdate?: boolean }; hasPartialUpdate?: boolean };
}

function checkPositions(test: Case, samples: Sample[]): string[] {
  const faults: string[] = [];
  const slowest = Math.min(...test.speeds);
  const fastest = Math.max(...test.speeds);
  const sign = test.direction === 'left' ? -1 : 1;
  for (let index = 1; index < samples.length; index++) {
    const before = samples[index - 1]!;
    const now = samples[index]!;
    const seconds = (now.time - before.time) / 1000;
    const least = slowest * seconds;
    const most = fastest * seconds;
    let moved = sign * (now.x - before.x);
    // Laying the track out again shifts it by a whole number of re-base distances.
    moved -= Math.round((moved - (least + most) / 2) / REBASE_PIXELS) * REBASE_PIXELS;
    const at = `${((now.time - samples[0]!.time) / 1000).toFixed(2)} s`;
    if (moved < least - TOLERANCE_PIXELS)
      faults.push(
        `at ${at} the track moved ${moved.toFixed(2)} px in ${(seconds * 1000).toFixed(1)} ms, ${(least - moved).toFixed(2)} px short of its pace`,
      );
    else if (moved > most + TOLERANCE_PIXELS)
      faults.push(
        `at ${at} the track moved ${moved.toFixed(2)} px in ${(seconds * 1000).toFixed(1)} ms, ${(moved - most).toFixed(2)} px past its pace`,
      );
    if (!now.running) faults.push(`at ${at} the track had no running animation`);
    else if (!now.started) faults.push(`at ${at} the track's animation had not started`);
  }
  return faults;
}

/** Frames in which Chrome drew nothing new, for the page's own renderer process. */
function lostFrames(events: TraceEvent[]): { lost: number; frames: number } {
  const perProcess = new Map<number, number>();
  for (const event of events)
    if (event.name === 'BeginMainThreadFrame')
      perProcess.set(event.pid, (perProcess.get(event.pid) ?? 0) + 1);
  const renderer = [...perProcess].sort((a, b) => b[1] - a[1])[0]?.[0];
  const mine = events.filter((event) => event.pid === renderer);
  return {
    // A partial update still drew the compositor's part of the frame, which is where the crawl is.
    lost: mine.filter(
      (event) =>
        event.name === 'DroppedFrame' &&
        !(event.args?.data?.hasPartialUpdate || event.args?.hasPartialUpdate),
    ).length,
    frames: mine.filter((event) => event.name === 'BeginFrame').length,
  };
}

const folder = await mkdtemp(join(tmpdir(), 'ograf-ticker-pacing-'));
const types: Record<string, string> = {
  '/index.html': 'text/html',
  '/descriptor.json': 'application/json',
  '/graphic-runtime.js': 'text/javascript',
};
const server = createServer((request, response) => {
  const path = new URL(request.url ?? '/', 'http://localhost').pathname;
  if (!types[path]) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'Content-Type': types[path], 'Cache-Control': 'no-store' });
  createReadStream(join(folder, path)).pipe(response);
});
let chrome: Chrome | undefined;
let failed = false;
try {
  await writeFile(join(folder, 'index.html'), page);
  await writeFile(join(folder, 'descriptor.json'), JSON.stringify(tickerDescriptor()));
  await copyFile(
    'packages/ograf-runtime/dist/graphic-runtime.js',
    join(folder, 'graphic-runtime.js'),
  ).catch(() => {
    throw new Error(
      'The runtime is not built. Run: npm run build --workspace @ograf-editor/ograf-runtime',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/index.html`;

  chrome = await Chrome.launch({ width: 1920, height: 1080 });
  const { targetId } = await chrome.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await chrome.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method: string, params: object = {}) => chrome!.send(method, params, sessionId);
  const evaluate = async (expression: string) => {
    const answer = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (answer.exceptionDetails)
      throw new Error(
        answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text,
      );
    return answer.result.value;
  };
  const errors: string[] = [];
  let trace: TraceEvent[] = [];
  let traceEnded = () => {};
  chrome.on(
    'Runtime.exceptionThrown',
    (event: { exceptionDetails: { text: string; exception?: { description?: string } } }) =>
      errors.push(event.exceptionDetails.exception?.description ?? event.exceptionDetails.text),
  );
  chrome.on(
    'Runtime.consoleAPICalled',
    (event: { type: string; args: Array<{ value?: unknown; description?: string }> }) => {
      if (event.type === 'error')
        errors.push(event.args.map((entry) => entry.value ?? entry.description ?? '').join(' '));
    },
  );
  chrome.on('Tracing.dataCollected', (event: { value: TraceEvent[] }) =>
    trace.push(...event.value),
  );
  chrome.on('Tracing.tracingComplete', () => traceEnded());
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1920,
    height: 1080,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: sampler });

  const measure = async (test: Case) => {
    errors.length = 0;
    trace = [];
    const data = {
      speed: test.speeds[0],
      policy: test.policy,
      direction: test.direction,
      headline: 'Councils agree new flood defences',
    };
    await send('Page.navigate', { url: address });
    for (let tries = 0; !(await evaluate('Boolean(window.graphic)')); tries++) {
      if (tries > 100) throw new Error(`The test page did not load: ${errors.join('; ')}`);
      await delay(100);
    }
    await evaluate(
      `window.data = ${JSON.stringify(data)};
       window.graphic.load({ renderType: 'realtime', renderCharacteristics: {}, data: window.data })
         .then(() => window.graphic.playAction({})).then(() => true)`,
    );
    // The entrance and the first laps are over before the measured stretch begins.
    await delay(1500);
    const ended = new Promise<void>((resolve) => (traceEnded = resolve));
    await send('Tracing.start', {
      transferMode: 'ReportEvents',
      traceConfig: {
        includedCategories: ['disabled-by-default-devtools.timeline.frame'],
        excludedCategories: ['*'],
      },
    });
    await evaluate(
      `(() => {
        const test = ${JSON.stringify(test)};
        let count = 0;
        window.failedUpdates = [];
        window.samples.length = 0;
        window.sampling = true;
        if (test.change !== 'none')
          window.changes = setInterval(() => {
            count += 1;
            window.data =
              test.change === 'speed'
                ? { ...window.data, speed: test.speeds[count % test.speeds.length] }
                : { ...window.data, headline: 'Headline ' + count + ': the bridge reopens after repairs' };
            window.graphic.updateAction({ data: window.data }).then(
              (answer) => answer && answer.statusCode !== 200 && window.failedUpdates.push(JSON.stringify(answer)),
              (error) => window.failedUpdates.push(String(error)),
            );
          }, test.changeEvery);
        return true;
      })()`,
    );
    await delay(SECONDS * 1000);
    const result: { samples: Sample[]; failedUpdates: string[] } = await evaluate(
      `(() => {
        window.sampling = false;
        clearInterval(window.changes);
        return { samples: window.samples, failedUpdates: window.failedUpdates };
      })()`,
    );
    await send('Tracing.end');
    await ended;

    const faults = checkPositions(test, result.samples);
    if (result.samples.length < SECONDS * 20)
      faults.push(`the page drew only ${result.samples.length} frames in ${SECONDS} s`);
    for (const update of result.failedUpdates) faults.push(`an update failed: ${update}`);
    for (const error of errors) faults.push(`the page reported an error: ${error}`);
    return { faults, checked: result.samples.length, ...lostFrames(trace) };
  };

  for (const test of cases) {
    const first = await measure(test);
    const faults = first.faults;
    let lost = `${first.lost} of ${first.frames} frames showed nothing new`;
    if (first.lost && positionsOnly) lost += ' (not judged)';
    else if (first.lost) {
      const second = await measure(test);
      faults.push(...second.faults);
      lost += `, then ${second.lost} of ${second.frames} in a second run`;
      if (second.lost) faults.push('frames showed nothing new in both runs');
    }
    failed ||= faults.length > 0;
    console.log(
      `${faults.length ? 'FAIL' : 'ok  '} ${test.name}: ${first.checked} frames checked, ${lost}`,
    );
    for (const fault of faults.slice(0, 12)) console.log(`     ${fault}`);
    if (faults.length > 12) console.log(`     and ${faults.length - 12} more`);
  }
} finally {
  await chrome?.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(folder, { recursive: true, force: true });
}
if (failed) {
  console.error('The ticker did not keep its pace.');
  process.exit(1);
}
console.log('The ticker kept its pace in every case.');
