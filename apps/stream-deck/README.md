# OGraf Studio for Stream Deck

Install the `.streamDeckPlugin` file on Windows through Stream Deck 7.1 or later. Stream Deck
provides the Node.js 24 runtime. Version 0.3.8 keeps the plugin and action IDs used by 0.3.5,
so existing profiles retain their key assignments.
Open a graphic in the standalone OGraf Studio server with Shared Live available.
Keep a Shared Live viewer or the operator page open to see the graphic respond.

The keys connect to Studio on the same computer. The default port is `4318`. Use the port from
the Studio **editor** URL.

## Use the included profile

When Stream Deck offers the **OGraf Studio** profile for your device, accept it and select it
from the profile menu. The profile is editable. Installing it leaves your active profile selected.
The installer includes layouts for Stream Deck + and Stream Deck + XL (Stream Deck 7.3 or later
for + XL). Both use the top-left group of keys and leave the dials free.

**Template sets** opens first. Select a lane, then a template if the lane offers several choices.

| Choice 1 | Choice 2 | Choice 3 | Choice 4 |
| -------- | -------- | -------- | -------- |
| Page     | Back     | Take     | Out      |

**Page** cycles through the available lanes or templates. **Back** returns to the lanes.
Green **Take** puts the selected template on air. Red **Out** clears the selected lane.

Swipe the touch strip to reach **Single template**. The top row contains **Previous Step**,
**Take In / Next** and **Take Out**. Swipe back for template sets.

If you already have the plugin and receive no prompt, import the matching `.streamDeckProfile`
from the plugin's `profiles` folder using Stream Deck preferences. You can also assign the
actions manually on other Stream Deck models.

## Single templates

Drag **Take In / Next**, **Previous Step**, and **Take Out** from the **OGraf Studio** category
onto three keys. Set the Studio port on each key when using a port other than `4318`. Shared Live
may start on the first Step when it publishes the graphic. Press **Take Out** to test the entrance
from off air.

## Template sets with Transition Logic

1. Place two or more **Browse Choice** keys and one each of **Browse Page**, **Browse Back**,
   **Take Template**, and **Take Lane Out**. Keep the default titles and icons so the plug-in
   can show the current choices and their published thumbnails.
2. Set the editor port in the settings of any browse key. This sets the port for all template
   set keys on that Stream Deck.
3. Open the template set in Studio so its lanes are published through Shared Live. The choice
   keys show the current set's lanes. Each key has a separate picture and a two-line title.
   Long titles shrink or end with an ellipsis. Only the displayed text is shortened.
   Press a lane to see its templates. A lane with one template
   selects it immediately. For a lane with several templates, press the one you want.
   Use **Browse Page** for more choices and **Browse Back** to return to lanes.
   A lane shows a thumbnail when all its choices share the same image. Template choices and
   **Take Template** show their own thumbnail when the published set includes one.
   **Take Lane Out** shows the selected lane's thumbnail when it has one. A small broadcast
   symbol above a lane name means no shared picture is available. Green **Take** names the
   selected template and red **Out** names its lane. The page key shows the current page and total.
4. Press **Take Template** to put the selection on air or **Take Lane Out** to run the selected
   lane's exit. Takes and Outs follow the set's authored transitions and lane dependencies.

The keys refresh when Studio publishes a different set. Select a lane and template again before
taking it on air. To monitor the output in Studio, choose **Live** in **Preview & Export** and
turn on **Shared Live**.

A checkmark means Studio accepted the cue. A warning triangle means the cue was rejected,
another cue is pending, or the connection was lost. Verify what played in the Shared Live
output.

## Build the installer

Use Node.js 24 for the plugin. Run from the repository root after `npm ci`:

```powershell
npm run package --workspace @ograf-editor/stream-deck
npm run test:package --workspace @ograf-editor/stream-deck
```

The Elgato CLI validates the plugin and writes the installer to `release/stream-deck/`.
The package test checks manifest SDK version 3, the runtime requirements, action IDs and both bundled layouts.
It verifies startup and the saved Studio port with both a readable manifest and a simulated
protected manifest on a Stream Deck 7.1 connection.

[Elgato applies DRM during Maker Console processing](https://docs.elgato.com/streamdeck/sdk/introduction/distribution/).
To test the protected build before publication, leave **Publish after review** unchecked on
upload. Download the processed installer from **Versions** and test it in Stream Deck.
