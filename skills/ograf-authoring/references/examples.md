# Example: one controller for repeating O/D rows

Create the definition and its first full-canvas layer in one revision-checked batch:

```json
[
  {
    "type": "set_tiling_pattern",
    "patch": {
      "name": "OD rows",
      "rows": 7,
      "seed": 42,
      "sequence": [
        { "symbolKey": "O", "gapScale": 0.5 },
        { "symbolKey": "D", "gapScale": 2 },
        { "symbolKey": "O", "gapScale": 1 }
      ]
    }
  }
]
```

At 50 fps this repeats exactly every 96 seconds. The built-in sources contain only O and D;
replace `symbols` to supply other vector art. Apply paint/effects to the returned layer ID.
For an outline or bloom, create another `pattern` layer with the returned `patternId` and matching
transform bounds; change its paint/effects only. For moving light spanning the composition, mask
a gradient rectangle with the pattern using `mode: "path"`, `hideSource: false`.

Double all speeds without touching keys: `set_tiling_pattern` with `patternName: "OD rows"`,
`patch: {cycleFrames: 2400}`. Add `rows: 9` to refit the layout; linked layer count stays unchanged.
Use `rowOverrides: [{row: 1, cycles: 0, blur: 2}]` to pause only row two; this replaces the override
array, so include existing overrides you want to retain. Omitted patch fields remain unchanged.

# Example: illuminated donut and independent matte

Use ordinary `ograf_apply_operations` operations. The path carries its own paint; the ellipse is
only needed when a separate moving reveal is intended. Assign semantics as appropriate afterward.

```json
[
  {
    "type": "add_layer",
    "kind": "donut",
    "name": "Letter O",
    "transform": { "x": 200, "y": 200, "width": 240, "height": 240 },
    "element": {
      "parametricShape": { "kind": "donut", "holeRatio": 0.5 },
      "fill": {
        "type": "linear",
        "angle": 90,
        "stops": [
          { "offset": 0, "color": "#17212b", "opacity": 1 },
          { "offset": 0.5, "color": "#aec9dd", "opacity": 1 },
          { "offset": 1, "color": "#17212b", "opacity": 1 }
        ]
      }
    }
  },
  {
    "type": "add_layer",
    "kind": "ellipse",
    "name": "Reveal matte",
    "transform": { "x": 160, "y": 160, "width": 320, "height": 320 },
    "element": { "fill": "#000000" },
    "effects": { "blur": 12 }
  },
  {
    "type": "set_layer_mask",
    "layerName": "Letter O",
    "sourceLayerName": "Reveal matte",
    "mode": "alpha"
  }
]
```

Black paint remains opaque in alpha mode. Animate `Reveal matte` independently for a moving
window; animate the O's `fill.stops[1].offset` for a light sweep. Use `mode: "path"` for a hard
geometric matte, or `inverted: true` for a cutout. Read `mask`, `isMaskOnly`, and `maskConsumers`
from scene queries before changing or deleting a shared source.

For a star use `{kind:"star",points:5,innerRatio:0.5}` or for a polygon use
`{kind:"polygon",sides:6}`. Ratios range from 0.01 to 0.99 and counts from 3 to 64.
Set the complete descriptor in `element.parametricShape` on add or `patch.parametricShape` with
`update_element`. Use `edit_path` with `action:"convert"` before editing individual vertices.

# Example: animated lower third

1. Read capabilities and the current revision, then call `create_recipe` with `recipe: "lower-third"` and the intended
   placement, initial headline/subheadline, field keys, and theme. Keep the default `wipe` for a
   professional mask reveal, or explicitly choose `stagger`, `slide`, or `none` when required.
2. Capture the returned layer, field, canvas-group, and timeline-group IDs. Refine the ordinary
   generated layers with normal element/transform operations and assign any additional semantic
   tags needed for later queries.
3. Read the timeline and confirm the default panel width wipe arrives with `cubic-out` and the End
   key uses `cubic-in`. Refine independent keys only when the brief needs motion beyond the recipe.
4. Use `ograf_apply_operations` with `mode: "preview"` for uncommitted visual refinements. If the
   change substantially affects layout/theme/motion, use `mode: "propose"` so the human can Accept
   or Reject it in OGraf Studio.
5. Run `ograf_validate_project` with `check: "design"`, then render entrance start, mid-motion, settled frame, and exit.
   Inspect property tracks to confirm stagger and independent easing.
6. Validate and certify. Save `.ogs` only if requested; export `.ograf.zip` only if requested.

Use a small number of coherent batches so undo remains meaningful. Bind a field created earlier in
the same batch by `fieldKey`; use `fieldId` after its creation result has been returned.

# Example: repeated forecast cells

1. Register shared icons once with `add_asset`; retain the returned `asset:<id>` references.
2. In one batch, build one complete `D1` cell, add its data fields, and bind by exact `layerName` and
   `fieldKey`. Same-batch selectors resolve creations from earlier operations.
3. Author the source cell's entrance, hold, and exit property tracks before duplication.
   For a wipe, set `clipChildren: true` on the body, assign the content layers' `parentId` to it,
   and animate only the body's `height`; use a gradient rectangle fill instead of a fixed sheen asset.
4. Dry-run, then commit one `duplicate_group` using:
   - `count` for the remaining cells;
   - `transformOffset` for column spacing;
   - `frameOffset` for the authored-key cascade;
   - `bindings: "clone"`;
   - `namePattern: "D{n} "`;
   - `fieldKeyRewrite: {from: "d1", to: "d{n}"}`;
   - `labelRewrite: {from: "Day 1", to: "Day {n}"}`.
5. Retarget cloned defaults with `set_data_field` by `fieldKey`; no project read is needed solely
   to recover copied field IDs.
6. Create a named, color-coded timeline group for each completed day cell using its returned layer
   IDs. This keeps the repeated animation rows navigable without changing the canvas groups or
   compiled OGraf result.
7. Sample the first, middle, and last cells with `ograf_sample_tracks`, then inspect the complete
   cascade with `ograf_capture` `mode: "strip"` and no explicit `frames`.
8. Run summary overflow validation with representative long values, broadcast lint, and exact OGraf
   certification before any requested save or export.

Lifecycle compatibility keys remain at Start/Step/End. Only authored non-lifecycle keys consume
positive `frameOffset` headroom.

For a simpler finite collection, select the source cell layers and use `create_repeater` with item
records, direction, and gap. It materializes grouped ordinary layers and independent fields with
semantic item/index tags. Use the lower-level `duplicate_group` workflow above when each copy needs
custom frame offsets, rewrite rules, or explicit binding share/clone/clear control.

For a variable leaderboard supplied by Reality Hub, add an `array` field whose `items` is an
`object` with scalar properties such as `name` and `score`. Group one row prototype, bind its text
layers to the array field with `sourcePath: ["name"]` and `["score"]`, then call
`set_runtime_collection` with that group, `{x:0,y:72}`, capacity 12, and truncate overflow. Use
`ograf_capture` with array `dataOverrides` to verify 0, 1, capacity, and over-capacity cases before
certification.

# Example: Brand Kit and linked component review

1. Create Brand Kit tokens such as `brand.primary`, `type.headline.family`, and
   `type.headline.size`; bind them to compatible layer properties.
2. Save the reviewed layer selection as a component. Insert linked instances for automatic source
   updates, or independent copies for graphics that will diverge.
3. Revise canonical source layers with `update_component_layer`, or promote one edited instance
   and new independent children using `save_component` with its `componentId`. Preview the operation or use
   `mode: "propose"` for visual review. New children keep their IDs; other instances retain overrides.
   Retarget any Transitions references before removing a referenced source child.
4. Accept only after the editor preview is correct; then query semantic roles/tags and rerun design
   QA to confirm every refreshed instance remains legible and on-air safe.

# Example: flashing and pulsing on-air title

1. Create or select the text layer and retain the desired finite entrance/exit tracks.
2. Call `set_layer_loop` with lifecycle activation, a 30-frame duration, and infinite repeats.
3. Add local `opacity` keys `0.2 → 1 → 0.2` with Sine easing.
4. Add local `width` and `height` keys `base → pulse → base` with independent Back/Quad easing.
5. Inspect with `ograf_get_project` `view: "timeline"`, then exercise `playAction`, capture multiple loop phases, and
   confirm `goToTime` returns the same pixels for the same scheduled timestamp.

The entrance Promise resolves normally while the loop continues. The loop never advances the
Graphic to another Step. The controller remains responsible for the next action.

## Matching embedded images

Start with an image layer, an operator field keyed `homeLogo` and embedded images named
`Macau.png` and `Fallback.png`. Replace example IDs with inspected IDs. Both operations
replace lists, so retain any other bindings and Rules. The Rule watches the existing
`homeLogo` field by ID and overrides the image when its value is `fallback`.

```json
[
  {
    "type": "set_layer_bindings",
    "layerId": "logoLayer",
    "bindings": [
      {
        "fieldKey": "homeLogo",
        "targetProperty": "src",
        "imageLookup": "embedded-name",
        "valueMap": { "MAC": "asset:macauImage" }
      }
    ]
  },
  {
    "type": "set_layer_visual_rules",
    "layerId": "logoLayer",
    "rules": [
      {
        "id": "useFallback",
        "name": "Fallback logo",
        "enabled": true,
        "fieldId": "logoField",
        "operator": "equals",
        "value": "fallback",
        "actions": [
          {
            "type": "property",
            "targetProperty": "src",
            "value": "Fallback.png",
            "imageLookup": "embedded-name"
          }
        ]
      }
    ]
  }
]
```

A binding may use `fieldId` instead of `fieldKey`. Keep explicit maps for aliases such as
`MAC` above. A mapped value wins before name matching. Try `{"homeLogo":"Macau.png"}`,
then `MAC`, then `fallback`. Verify the visible image for each value in Preview and export.
Match is exact, including case. Each template checks its own saved image order, including
original filenames. The first match wins silently. An unknown bare name supplies no replacement.
Omit `imageLookup` to keep ordinary URL or asset behavior.

In **Properties → Data Bindings → Image lookup**, select **Match by name**.
**Test with an embedded image** sets Test Data. Use **Data → Fields** to change the saved
default. In Playout Controls and exported HTML, use **Choose image…** on an image field
for a local file or paste a URL. The current picture remains while decoding and on failure.
Apply staged lane edits with Take or Update. Server command limits still apply.

## Image sequence timing

For an existing sequence of three images, delay automatic playback to composition frame 12.
Image 1 holds until then. In Studio use the sequence start marker or **Auto start frame**.

```json
{ "type": "update_element", "layerId": "sequence", "patch": { "startFrame": 12 } }
```

For manual playback instead, key **Source Frame**. These keys reverse from image 3 to 1
over eight timeline frames. A second equal value holds the first image.

```json
{
  "type": "set_property_track",
  "layerId": "sequence",
  "property": "sourceFrame",
  "keys": [
    { "frame": 0, "value": 3 },
    { "frame": 8, "value": 1, "easing": "linear" },
    { "frame": 12, "value": 1 }
  ]
}
```

Seek frames 0, 4, 8, 12 and 4 again. Expect images 3, 2, 1, 1 and 2. Deleting all
`sourceFrame` keys restores the sequence's automatic start, FPS and Loop settings.
