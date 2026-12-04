# OGraf Studio for Stream Deck

Install the `.streamDeckPlugin` file on Windows through the Elgato Stream Deck app.
Open a single graphic in the standalone OGraf Studio server with Shared Live enabled.
Drag **Take In / Next**, **Previous Step**, and **Take Out** from the **OGraf Studio** category
onto three keys.

The keys connect to Studio on the same computer. The default port is `4318`. If Studio is
running on another port, select each key in Stream Deck and enter the port from the **editor**
URL. Keep a synced Shared Live output or the operator page open to see the graphic respond.
Shared Live may start on the first Step when it publishes the graphic. Press **Take Out** to
test the entrance from off air.

A checkmark means Studio accepted the cue. A warning triangle means the cue was rejected,
another cue is pending, or the connection was lost. Verify what played in the Shared Live
output. The plugin sends commands only for single graphics.

## Build the installer

Run from the repository root after `npm ci`:

```powershell
npm run package --workspace @ograf-editor/stream-deck
```

The Elgato CLI validates the plugin and writes the installer to `release/stream-deck/`.
