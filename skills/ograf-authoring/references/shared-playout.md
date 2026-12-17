# Shared Live and operator controls

Use standalone Studio with a nonempty graphic. Opening a document publishes a playback
copy. Check its name and on-air state. A working link alone does not confirm a publication.
Keep the server running. The browser can close after publication.

## Choose the session

**Preview & Export → Live** plays locally. Enable **Shared Live** in that pane to control the
published session. Turning it off leaves external operators connected. **Rendered** inspects
exact times locally and clears the toggle. Reopen the document to publish ordinary design edits.
Changing a set's membership, names or transitions also refreshes the published set.

MCP's default [coordinated playout session](./template-sets-and-crops.md#live-playout) is
independent of Shared Live. Read `ograf_get_playout` before `ograf_control_playout`.
For Studio's combined transition preview, `target:"preview"` permits inspection and Update
after a UI Take. Neither target configures the Dock's private rehearsal monitor, network,
pairing or device keys. Confirm the intended output before a live cue.

## Network and links

Use **File → Preferences → Network** in standalone Studio. **Localhost only** restricts links
to this computer. **Automatic LAN** selects the first private IPv4 address or localhost.
**Custom interface** selects an assigned address. A missing saved address falls back to
localhost with a warning. **Refresh interfaces** after a network change.

**Apply** saves the choices across projects. Changing the address moves playout and refreshes
links and QR codes. The editor and MCP remain on loopback. Explicit `--playout-host` and
`--require-dock-pairing` take precedence at startup. `--no-playout` disables shared playout.
Use a trusted network. Anyone who can reach the public viewing links can see the graphic.

In **Preview & Export → Export**, copy the link Studio displays. Playout usually uses the
editor port plus two. Refresh saved browser sources and Docks after an address change.

| Destination                       | Use                                                                                                                                             |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Output · `/output/`               | Read-only transparent Program feed. Use as an OBS or vMix browser source at the authored dimensions.                                            |
| Interactive preview · `/preview/` | Right-click for local controls. **Sync viewers** follows Program and makes viewers read-only. With sync off, each viewer controls its own copy. |
| Controller · `/control/`          | Paired operator page. Right-click for controls.                                                                                                 |
| Dock · `/dock/`                   | Separate link with persistent controls for an OBS custom browser dock or a vMix panel.                                                          |

Output, Controller and Dock each have a Copy action. Select a link to show its LAN QR code.
In the terminal use arrows to select a destination. Space toggles Interactive preview only
on Output. Local Docks open directly by default.
**Require pairing for local Dock** adds a code check. Remote Docks and the full Controller
always require pairing. Under Controller or Dock choose **Create pairing code**. Enter the one-use
eight-digit code in the requesting browser within five minutes. Pair each browser separately.
Never share legacy links containing operator secrets.

## Rehearse and take

In **View → Single monitor** the picture is Preview. Green Preview controls rehearse locally,
without live Data Connections. Stage fields and check **Preview data** or the lane's **Update**.
Red Program controls affect the live output. **Take to Program** sends the rehearsed step
and fields for a standalone graphic. On the same step only changed fields are sent. An empty
preview or unchanged state can disable Take. Plain sets take the chosen template from its
entrance. Coordinated sets use lane transitions. Use Program to update or take out.

**Preview + Program** shows both pictures. In Single monitor, Properties move beside Preview
when at least 660 px remain after Templates, otherwise below. Move, collapse or resize the
Templates sidebar to make space. The browser remembers the layout.

## Stream Deck

Use the Windows plugin with Stream Deck 7.1+ on the Studio machine. Select the editable
OGraf Studio profile for Stream Deck + or + XL (7.3+ for + XL). On the template-set page,
use the four top keys to choose a lane, then a template if needed. Below, Page browses
choices, Back returns to lanes, green Take airs the selection and red Out clears the lane.
Swipe the touch strip for Previous Step, Take In / Next and Take Out.

Use the **editor** port (default 4318). A browse key sets it for all set controls on that
device. Single-template keys each have their own port. Check actual output after cues.

See the [Studio guide](https://github.com/zerodensity/ograf-studio/blob/dev/docs/USER_GUIDE.md#show-the-live-session-in-obs)
and [Stream Deck setup](https://github.com/zerodensity/ograf-studio/blob/dev/apps/stream-deck/README.md).
