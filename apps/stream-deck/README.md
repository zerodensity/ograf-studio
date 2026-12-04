# OGraf Studio for Stream Deck

Install the `.streamDeckPlugin` file on Windows through the Elgato Stream Deck app.
Open a graphic in the standalone OGraf Studio server with Shared Live available.
Keep a Shared Live viewer or the operator page open to see the graphic respond.

The keys connect to Studio on the same computer. The default port is `4318`. If Studio is
running on another port, select each key in Stream Deck and enter the port from the **editor**
URL.

## Single templates

Drag **Take In / Next**, **Previous Step**, and **Take Out** from the **OGraf Studio** category
onto three keys. Shared Live may start on the first Step when it publishes the graphic. Press
**Take Out** to test the entrance from off air.

## Template sets with Transition Logic

1. Open the template set in Studio so its lanes are published through Shared Live.
2. Assign **Take Template** to a key. In the key settings, choose a **Lane** and the **Template**
   to take in that lane. For example, assign one key to a headline and a second key to a bug.
3. Assign **Take Lane Out** to another key and choose the lane to take out. Takes and Outs follow
   the set's authored transitions and lane dependencies.

Use **Refresh targets** after adding a lane or template. When you switch to a different set,
select the key's target again. To see cues in Studio, choose **Live** in **Preview & Export**
and turn on **Shared Live**.

A checkmark means Studio accepted the cue. A warning triangle means the cue was rejected,
another cue is pending, or the connection was lost. Verify what played in the Shared Live
output.

## Build the installer

Run from the repository root after `npm ci`:

```powershell
npm run package --workspace @ograf-editor/stream-deck
```

The Elgato CLI validates the plugin and writes the installer to `release/stream-deck/`.
