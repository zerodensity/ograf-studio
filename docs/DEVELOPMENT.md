# Development and deployment

[Back to overview](../README.md) · [Using Studio](USER_GUIDE.md) · [AI authoring](AI_AUTHORING.md)

These instructions describe the 0.50.0 source line. See the [release notes](releases/0.50.0.md).

## Requirements

- Node.js 22 or newer
- npm
- [Bun 1.3.11](https://bun.sh/) to build the included first-party plugins from their sources
- A modern Chromium-based browser is recommended for the File System Access API; other browsers use
  download/upload fallbacks.

## Quick start

From your cloned repository root:

```powershell
npm ci
npm run dev
```

Open `http://localhost:5173/`.

Editor development and production builds regenerate the included shader packs, Broadcast Motion
and Chart.js bundles. Their exact hashes are compiled into the application, and their archives
are served locally, including in the offline standalone executable. `npm run plugins:bundle`
regenerates these assets explicitly; `npm run plugins:check` verifies their source and byte pins.

The root development command builds the runtime bundle before starting Vite. If you change
`packages/ograf-runtime/src` while the editor is already running, rebuild it explicitly:

```powershell
npm run build --workspace @ograf-editor/ograf-runtime
```

### Build version

Studio's displayed version and standalone executable metadata come from the root `package.json`.
For this source line, check it with:

```powershell
npm pkg get version
# Expected: "0.50.0"
```

Restart the development server or rebuild after changing the version. Packaging creates local
artifacts; it does not create a Git tag or publish a GitHub release.

## Run the MCP server

Start the editor first, then use a second terminal:

```powershell
npm run mcp:start
```

Endpoints:

- MCP: `http://127.0.0.1:4318/mcp`
- Editor bridge: `ws://127.0.0.1:4318/editor`
- Health: `http://127.0.0.1:4318/health`

To start the editor and MCP server together as hidden background processes, run:

```powershell
npm run start:all
```

The command skips a service that is already online, waits up to 45 seconds for both endpoints, and
writes stdout/stderr logs under `.logs`.

### Single-executable server

The optional standalone distributions serve the production editor, MCP endpoint, editor WebSocket,
health endpoint, fonts, icons, application assets, and matching OGraf Authoring skill from one
headless executable per operating system and architecture. Source checkouts can use `npm run dev`,
`npm run mcp:start`, or `npm run start:all`.

Install [Bun](https://bun.sh/) on the build machine, then run:

```powershell
npm run server:package
```

This creates the Windows x64 executable. Build the complete release matrix with:

```powershell
npm run server:package:all
```

The default matrix builds all five release executables. To build and verify a subset locally,
set `OGRAF_STANDALONE_PLATFORMS` to a comma-separated list drawn from `windows`, `linux` and
`macos`. Unset it for a complete build.

| Operating system | Architecture  | Artifact                        |
| ---------------- | ------------- | ------------------------------- |
| Windows          | x64           | `OGrafStudioServer.exe`         |
| macOS            | Intel x64     | `OGrafStudioServer-macos-x64`   |
| macOS            | Apple Silicon | `OGrafStudioServer-macos-arm64` |
| Linux            | x64           | `OGrafStudioServer-linux-x64`   |
| Linux            | ARM64         | `OGrafStudioServer-linux-arm64` |

Destination machines need only the executable for their platform and a browser. See the
[startup and verification guide](USER_GUIDE.md#download-and-start-studio) for checksum and
launch instructions on all platforms. On Windows, run one of these commands from the folder
containing the executable.

```powershell
.\OGrafStudioServer.exe
.\OGrafStudioServer.exe --open
.\OGrafStudioServer.exe --port 4400 --workspace "D:\OGraf Projects"
```

The standalone listener for the editor and MCP binds to `127.0.0.1`. Its default writable
workspace is `Documents\OGraf Studio\Projects`; `--workspace` and the existing
`OGRAF_WORKSPACE_ROOT` environment variable can override it. `--open` launches the system browser,
while the default remains suitable for a console or background process. Run
`OGrafStudioServer.exe --help` for the complete option list.

### View Studio's Live preview on the LAN

Studio lists **Output** (`/output/`), **Controller** (`/control/`) and **Dock** (`/dock/`)
as separate links. **Interactive preview** changes only the Output destination to `/preview/`.
Selecting a link leaves the shared session, access rules and previously saved links intact.

With a LAN address and an interactive color terminal, use the arrows to select a destination
and Space on Output to toggle interactive preview. The terminal shows one QR code for the selected URL.
The viewer waits until Studio opens a template with playout content. Starting an empty template
keeps any existing shared session on air until the new template has content to publish.

Opening a template or template set prepares a playback copy in memory. In **Preview & Export**,
choose **Live** and enable **Shared Live** to control the published session. Turning it off
returns the pane to local playback while external controls stay connected. The designer can
keep editing the source document separately. Opening another template updates the viewer
at the same URL.

A set is published again when its template list or its transition logic changes. That request
names the publication it updates (`replaces`), and the server then keeps the publication ID and
carries the command journal into the new package, so Program is neither restarted nor taken in.
Commands the new package no longer accepts are dropped; a lane whose state was removed goes empty.
A request without `replaces`, or one naming a publication that is no longer current, starts a new
session with a Take in.

Use the viewer on a trusted LAN. Anyone who can reach its URL can watch and retrieve the browser's
playback files, including packaged assets and authored data defaults. Run the shared session from
Studio or **Controller**. Right-click the graphic in the full controller to open the controls.
With **Sync viewers** checked, viewers follow the shared session and their playout controls are
read-only. Uncheck it to give each viewer their own controls and data, then check it again to restore
the operator's current output on every viewer. Independent controls act only in that browser.

The synced Live preview forwards the operator's pointer position and the graphic's mouse and
keyboard interactions to connected viewers. The viewer shows the operator's pointer over the
graphic. Studio shortcuts and typing in control fields stay local. Inputs are delivered live and
are outside the command replay used by a reconnecting viewer.

Keep the Studio server process running after closing the editor tab. Reconnecting synced viewers
restore the current playback copy, accepted commands, and last received live data. Configured
Studio Data Connections run from the editor tab and send their latest exposed values separately
from playout commands. Each browser renders at its own cadence. If a browser cannot start
playback, **Retry preview** reloads the current session in that browser.

The default **Output** link serves the shared graphic on a transparent page for a browser source
in OBS or a vision mixer. It has no controls, status text or operator pointer. The
output follows Studio and the operator even while **Sync viewers** is unchecked. It reports a
graphic that fails to load in the browser console; reload the source to try again.

The **Dock** link keeps controls visible in an OBS custom browser dock or a vMix panel.
**Program** is the shared session. **Preview** is a second
copy of the graphic that the page loads for itself, off air; the **Preview** set of buttons runs
its commands on that copy only and sends nothing to the server, so no other page sees them. The
dock therefore runs two copies of the graphic.

Single monitor keeps both control rows available below Preview. The CSS container measures the
workspace after the Templates pane is laid out. It moves properties into a separate scrollable
column at 660 CSS pixels without recreating the players or inputs.

A standalone Dock Take with changed fields and a different target step submits one
`{ kind: "take", goto, data }` command. The server checks the revision, exposed fields and
journal capacity before accepting either change. It emits the existing `update` and `play`
entries in order and acknowledges their last revision. A duplicate request reuses that receipt.
A change on the same step uses only `update`, and a step-only Take uses `play` with `goto`.
Plain sets use `take-template` and coordinated states use `transition.take` as before.

The fixed operator and dock entry points are `/control/` and `/dock/` on the shared playout
listener. A Dock browser connecting directly from the Studio computer opens without a code.
Enable **Require pairing for local Dock** in **File → Preferences → Network** or start Studio
with `--require-dock-pairing` to require pairing there too. The server compares the
connection's TCP endpoints with the bound interface to recognize same-computer traffic, so a
reverse proxy on the Studio computer should use `--require-dock-pairing`. The full controller and
connections from other computers require pairing.

`POST /api/shared-playout/pairing-code` is a same-origin Studio request without a body and returns
`{code, expiresAt}` with the expiry in epoch milliseconds. Codes last five minutes, work once, and
are replaced when Studio generates a new code. Pairing works before a publication exists. OBS and
Chrome pair separately, and each remembers pairing on reload.

Keep pairing scoped to the playout address and port. Browser cookies are not intrinsically
port-scoped, so separate listeners must not reuse another listener's authorization. The editor/MCP
port remains distinct from the playout port. Viewer and Output links provide read-only access.
Operators press Take to bring a graphic on air.

Legacy secret-bearing control links remain supported. Studio creates their key once and keeps it
in `playout-operator-key` in the user's Studio settings folder
(`%LOCALAPPDATA%\OGrafStudio` on Windows, `~/Library/Application Support/OGrafStudio` on macOS,
`$XDG_CONFIG_HOME/OGrafStudio` or `~/.config/OGrafStudio` on Linux), so both links stay the same
after a restart on the same playout address and port. Deleting that file and restarting Studio
revokes paired browsers as well as old secret-bearing links. If the file cannot be read or
written, Studio warns in the console and uses a key for that run only.

Standalone Studio stores the access mode, a custom IP when selected and the local Dock pairing
setting in `network.json` in the same settings folder. Automatic LAN selects the first private
IPv4 address at startup or Apply, falling back to loopback. A missing custom address also uses
loopback and leaves the saved choice intact. An unreadable profile defaults to loopback with
pairing required. Explicit `--playout-host` and `--require-dock-pairing` options take precedence
at startup and leave the file unchanged. Use `--playout-port` to change the port or
`--no-playout` to disable the listener and Network preferences.

The local editor reads and applies preferences with GET and PUT on `/api/studio/network`
and the header `X-OGraf-Network-Preferences: 1`. The editor and MCP stay on loopback. When
changing address, Studio binds the replacement listener before saving the settings and
switching traffic. A failed bind or save leaves the previous listener active. The live
publication and playback state survive. Address changes invalidate unused pairing codes.

### Export the bundled skill or print the setup prompt

The executable contains the full version-matched `ograf-authoring.zip`. The startup hint shows
how to print a setup prompt for an external AI client. On Windows, for example:

```powershell
.\OGrafStudioServer.exe --print-setup-prompt
.\OGrafStudioServer.exe --export-skill .\ograf-authoring.zip
```

Each command exits after printing the prompt or writing the archive. The export requires a fresh
path and preserves existing files. Use the filename for your platform. See the client install
locations and source setup fallback in the [AI authoring guide](AI_AUTHORING.md#set-up-an-external-ai-client).

For source-level testing of the same combined host, use `npm run server:start`. This command requires
Bun because it runs the TypeScript entry point directly; only the generated executable is
self-contained.

The release workflow applies an ad hoc integrity signature to each raw macOS executable
before verification. These builds have no Apple Developer ID signature or notarization.
macOS may block a download even when the native startup tests pass.

The Windows executable is unsigned and carries Zero Density
version metadata and the OGraf icon. Check `RELEASE-MANIFEST.json` and `SHA256SUMS.txt`
in the GitHub release for the source revision and artifact hashes.

The Windows release build uses Node.js 24 to package and test the separate
`com.zerodensity.ograf-studio.streamDeckPlugin` installer. Its own version and minimum
Stream Deck version appear under `streamDeckPlugin` in the release manifest. The installer
also has an entry in `artifacts` and `SHA256SUMS.txt`. Both tag builds and manual builds of
current releases check the tested installer's SHA-256 before publication. Run
`node --test scripts/releaseArtifacts.test.mjs` to exercise these checks locally.

The source-level `npm run mcp:start` server also binds only to loopback, but defaults its writable
workspace to the repository root. Set `OGRAF_WORKSPACE_ROOT` before starting that command to use a
different confined workspace. Set `OGRAF_MCP_PORT` to change port `4318`, and set the editor's
`VITE_OGRAF_AGENT_BRIDGE_URL` to the matching WebSocket URL when changing the port.

### Count what agents call

The server can count which tools and operation types agents call, and which calls it refuses. The
counts show what the tool list is used for, which earlier names are still called, and where agents
fail. Counting is off unless `OGRAF_AGENT_USAGE_FILE` names a file:

```powershell
$env:OGRAF_AGENT_USAGE_FILE = "$env:LOCALAPPDATA\OGraf Studio\agent-usage.json"
```

The file is JSON with one section for MCP clients and one for the built-in AI Assistant. It holds
names and counts only: a tool with the choice it was called with, an operation type, and the
shape of a refusal, in which quoted names, IDs and numbers are replaced. Nothing from a project is
kept and nothing is sent anywhere. Later runs add to the same file; delete it to start again.

## Can the editor run without a backend?

Yes. The visual editor is a client-side application and can author, preview, import, certify, save
`.ogs`, and export `.ograf.zip` files without the MCP server. Autosave uses browser storage, and
explicit saves use the browser file picker or downloads.

Without the MCP server you lose:

- external agent/tool access;
- revision-checked MCP mutations, agent undo/redo, and temporary MCP sessions;
- MCP-requested PNG captures, contact sheets, and text measurements;
- agent-controlled certified save/export to a workspace path.

Normal visual editing and browser-driven save/export remain available. A production build can be
served as static files; the MCP server is an optional authoring companion, not an application
backend.

## Verification

Run the complete local gate before publishing changes:

```powershell
npm run verify
```

It checks generated MCP contract drift, formatting, lint, every workspace typecheck, all tests, the
OGraf runtime bundle, and the editor production build. `npm test` also prebuilds the ignored runtime
bundle so tests work in a fresh clone.

### Ticker pacing

After changing how a native ticker moves, play one in headless Chrome and check every frame:

```powershell
npm run ticker:pacing
```

It runs a steady crawl in both directions, headline updates under both update policies and speed
changes under both. In every frame the track must have moved by its speed times the frame time;
this holds on any machine. It also counts the frames in which Chrome drew nothing new. Any machine
loses a frame now and then, so a case that lost frames runs a second time and fails when it loses
frames again. That verdict needs a GPU; without one, as in CI, add `-- --positions-only`. Set
`CHROME_PATH` when Chrome is not in its usual place.

## Authoring skill bundle freshness

Build commands regenerate `skills/ograf-authoring/ograf-authoring.zip` from the canonical skill,
references, and metadata. Entries are sorted, line endings normalized, and timestamps fixed, so
unchanged sources produce the same archive. The archive excludes itself.
Standalone builds embed these exact bytes. The separate release ZIP uses the same archive for
manual installs and clients that accept ZIP uploads.

```powershell
npm run skill:package
npm run skill:check
npm run hooks:install
```

The first build installs the repository's pre-push guard when no custom hook is configured. It checks
the **committed revision being pushed**, so a freshly rebuilt but uncommitted ZIP cannot hide a stale
archive in the commit. Commit the rebuilt ZIP alongside skill changes. Custom hook configurations
are preserved; chain `node scripts/packageAuthoringSkill.mjs --check-push` from the existing pre-push
hook, passing its standard input. `npm run verify` also checks ZIP/source parity.

The guard is configured per checkout. When `extensions.worktreeConfig` is on, each checkout records
its own `.githooks` path with `git config --worktree`, so the shared `.git/config` is never changed
and removing one worktree cannot disarm another. Without that extension a linked worktree has no
config of its own: run `npm run hooks:install` from the main checkout instead.

## Repository layout

- `apps/editor` — React/Vite visual editor.
- `apps/mcp-server` — localhost Streamable HTTP MCP server and editor bridge.
- `packages/agent-tools` — transport-neutral canonical tool records, provider schemas, generated
  authoring prompt, and bridge/workspace ports shared by MCP and the in-app agent.
- `packages/scene-model` — canonical editable project model and migrations.
- `packages/authoring-core` — framework-neutral revisioned authoring operations.
- `packages/codegen` — manifest, descriptor, and export artifact compiler.
- `packages/ograf-runtime` — descriptor-driven OGraf `Graphic` custom element.
- `packages/validation` — official-schema and semantic validation.
- `skills/ograf-authoring` — reusable MCP authoring skill and references.
- `docs/generated` — generated public MCP tool/schema contracts; regenerate
  instead of editing by hand.
- `templates` — example editable sources and OGraf packages.
- `fixtures/ograf-schema` — vendored OGraf schema closure used by validation.

See [Using Studio](USER_GUIDE.md) for supported workflows and compatibility notes,
and [Contributing](../CONTRIBUTING.md) for community development guidance.
