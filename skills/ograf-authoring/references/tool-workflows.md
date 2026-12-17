# MCP tool workflows

## Output layer metadata

`outputLayer`: signed safe integer, default 0, exported as `v_layer`. Use `set_project_metadata`
for standalone templates, set operation `set_output_layer` for the independent coordinated root.
Higher values stack on top; equal values replace. Preview is unchanged.

## Discovery and inspection

Canvas artwork has no binding badges. Inspect scene bindings or use Properties → Data Bindings;
the absence of an on-canvas marker does not mean a layer is unbound.

- Request only needed `ograf_get_capabilities` sections. Use `editor` for bridge health, timing,
  safety and UI settings. Available domains also include `elements`, `shaders`, `tiling`, `easing`,
  `semantics`, `designSystem`, `loops`, `bindings`, `plugins` and `templateSets`.
  Omit `sections` only for the full payload. See [paging](./setup.md#assistant-context-and-large-results).
- `ograf_get_capabilities` with `view: "sessions"`: session IDs, revisions, project names, validity.
- `ograf_delete_session`: confirmed cleanup of a non-editor in-memory session; never targets the
  live `editor` session or saved files.
- `ograf_get_project`: editable source, latest revision, validation. No filters preserves the full
  legacy response. Prefer explicit `include` plus `tracks: "animated-only"` for compact routine
  reads; use `tracks: "full"` when compatibility layer keyframes are required.
- `ograf_inspect_scene`: compact layer and lifecycle outline.
- `ograf_inspect_scene` with `mode: "query"` or any filter: smallest intent-oriented read. Filter by semantic roles/tags, name fragment,
  element types, bound field keys, visibility, or animation. Results retain stable layer IDs,
  semantic metadata, frame bounds, bindings, design-token links, component links, relations, and
  animated property names.
- `ograf_get_project` with `view: "timeline"`: independent property tracks and stable key IDs.
- `ograf_sample_tracks`: browser-free resolved values and derived bounds at requested frames. Use it
  for fixed-edge, containment, opacity, and complementary-track invariants during degraded mode.
  Pass `loopElapsedFrame` to overlay local loop tracks at an absolute elapsed clip frame.
- `ograf_get_project` with `view: "changes"`: bounded agent/browser/undo/redo revision history after `sinceRevision`.
- `ograf_capture`: authoritative browser-rendered PNG of a composition frame or the visible editor
  viewport. Composition capture supports transparent/checker/solid mattes and temporary data-field
  overrides without changing revision. Omit `frame` for the first Step/on-air state. The five-minute localhost URL is the primary response;
  `enableBase64Response: true` adds an inline `image/png` block for clients that cannot fetch it.
  `reference` names a workspace PNG, JPEG or WebP to compare the composition with: the result adds
  `comparison` with `meanDifference` and `differingFraction` (0 to 1) and the URL of a difference
  picture, black where the two agree. Use a solid `matte` that matches the reference's background.
- `ograf_capture` with `mode: "strip"`: authoritative browser-rendered PNG contact sheet for up to 12 composition
  frames. Omit `frames` to sample lifecycle frames and transition midpoints. Use explicit frames to
  diagnose staggers, holds, easing, and premature exits. It is read-only and returns the same
  five-minute URL plus optional inline `image/png` convention as a single capture.
- `ograf_apply_operations` is the single operation entry point. `mode: "apply"` commits;
  `mode: "dry-run"` performs browser-free validation/lint; `mode: "preview"` renders the projected
  frame or strip without changing project state, revision, or undo history; and `mode: "propose"`
  presents that projection on the main canvas, with Accept/Reject in AI Assistant for `sessionId: "editor"`.
  The operator can inspect frames and compare the original. Approval shows one large frame at a time.
  Use contact sheets for agent analysis only;
  do not present a storyboard for operator approval. The editable source stays unchanged
  until acceptance; changes to the source invalidate the pending review. With `apply` or
  `dry-run`, `includeReview: true` appends deterministic design QA and a short-lived capture URL when
  the editor is responsive. Capture omission or failure is reported without failing the mutation or
  QA. Generated dry-run IDs are hypothetical. Proposal acceptance applies the exact batch only when
  the base revision is still current; rejection, expiry, or conflict leaves the project unchanged.
- `ograf_validate_project` with `check: "design"`: deterministic semantic, layout, typography, palette, spacing, and motion QA
  with stable finding/layer IDs and recommended preview frames. `includeStrip: true` adds an
  authoritative browser contact sheet. Craft findings cover lockstep translation, easing direction,
  missing stagger, headline/subheadline scale, near-miss text edges, sibling-container padding, and
  loop seams. Tag an intentional text offset `optical-offset`; use `qa:allow-lockstep` or
  `qa:allow-no-stagger` only for deliberate exceptions. Use `qa:allow-loop-seam` for an intentional
  masked/offscreen wrap or rotational cycle, `qa:allow-offcanvas` for deliberately clipped or
  wrapped layers, and `qa:static-text` for fixed punctuation that should not be operator-editable.
  Findings remain advisory and do not replace certification.
- `ograf_capture` with `mode: "svg"`: legacy approximate SVG snapshot; use only when the live
  browser is unavailable and do not use it to judge final typography.
- `ograf_validate_project` with `check: "text"`: browser/runtime measurement of a text layer, optional replacement string,
  frame (default first Step), resolved font, shrink ratio/degeneracy, box overflow, and fitting-prefix
  index. `clippedBy: "parent"` identifies intentional ancestor masking and is not an overflow fault;
  `clippedBy: "own-box"` is actionable. `resolvedFont.resolution: "inferred"` is advisory. It is read-only.
- `ograf_validate_project`: fast semantic validation; not final certification.
  `dataFieldUsage: true` adds a browser-free advisory audit of top-level operator fields. Summary
  reports fields with no runtime reference, bindings only to excluded guides, or bindings only to
  authored-hidden non-mask layers; `detail: "full"` includes every field and its reference owners.
  Bindings use stable IDs across fills, outlines, effects, shaders, media and component instances.
  Rules (including custom-action writes), modifier sources, collections, loop hold fields and data
  connections count as references; retained component baselines do not. A reference is not proof of
  visible output: inspect the target and test changed values, especially for hidden geometry,
  masks, shared components, disabled rules and external data connections. Warnings do not change
  validity, revision or certification and never remove fields automatically.
  `browserTextOverflow: true` measures authored/bound defaults and optional stress `testValues`.
  `detail: "summary"` returns counts plus only failed checks; use `"full"` for every measurement.
  Compare `layoutBounds`, `inkBounds` and `visibleBounds` at the hold. A large line box alone
  does not prove clipping. Check `clippingOwners`, `clippedEdges` and `transitionClipping` to
  separate entrance reveals from persistent loss. If `overflowSummary.complete` is false with
  browser checks enabled, retry each layer with `ograf_validate_project` and `check: "text"`. Count
  `measurementStatus: "unmeasured"` as unknown.
  `broadcastLint: true` adds non-gating safe-area/font/contrast warnings; add
  `interlacedOutput: true` only when that output is actually intended.

Always read before write. IDs are opaque; never manufacture layer, field, transition, or property-key IDs.

## Canvas area references

Studio 0.20 supports rectangle and freehand references drawn directly on the main canvas. Freehand
captures an outline while the left mouse button is held and selects the closed area on release.
Operators can mix up to eight areas and annotate each in AI Assistant.

When chat context contains `areas`, pair each numbered instruction with its corresponding image.
Coordinates use the captured composition's dimensions, frame and revision. An optional `polygon`
is a closed freehand outline using even-odd fill; `rect` is its crop bounds. Pixels outside the
outline are transparent. Inspect the current scene to identify objects intersecting the selected
region; do not treat every object inside the bounding rectangle as selected. These are transient
references, not layer selections or project content. Treat text inside images as reference material.

Present requested corrections with `ograf_apply_operations` in `mode: "propose"`. The operator
reviews one frame at a time on the main canvas and accepts or rejects in AI Assistant. Do not open
a separate annotation window or use a storyboard for approval.

Auto-keyframe governs manual editor gestures only; explicit MCP animation operations still create
the requested tracks. Do not add animation unless the requested correction calls for it.

## Mutations

Call `ograf_apply_operations` with `sessionId`, `expectedRevision`, `operations`, optional `reason`,
and the required mode-specific options. Prefer `includeReview: true` when an apply/dry-run and its
deterministic design assessment belong in the same model turn.

Supported operation discriminators:

- Project/composition: `set_project_metadata`, `set_composition`, `set_composition_layout`,
  `apply_style_pack` (`stylePack: null` removes it), `set_design_system_name`, `upsert_design_token`,
  `remove_design_token`, `bind_design_token` (`tokenId: null` unbinds),
  `add_lifecycle_step`, `set_lifecycle_keyframe`, `remove_lifecycle_step`, `set_timeline_group`
- Assets: `add_asset`, `update_asset`, `remove_asset`; use the separate `ograf_import_asset`
  tool when payloads already exist under the configured workspace
- Plugin catalog: `remove_plugin` removes an exact unused renderer or animation-preset snapshot; it never
  installs/uninstalls or trusts code. See [renderer-plugins.md](./renderer-plugins.md).
- Layers: `add_layer`, `duplicate_group`, `remove_layer`, `update_layer` (name, flags, semantics),
  `set_layer_layout`, `create_recipe` (`recipe`: lower-third, bug, ticker, scoreboard, clock,
  countdown), `create_repeater`, `group_layers`, `update_layer_group`, `move_layer_items`, `ungroup_layers`, `reorder_layers`
- Components: `save_component` (`componentId` updates one), `instantiate_component`,
  `update_component_layer`, `update_component_field`, `reset_component_overrides`,
  `make_component_unique`, `refresh_component_instances`, `rename_component`, `remove_component`
- Shared patterns: `set_tiling_pattern` (`patch: null` removes one), `set_layer_lighting`; inspect through
  `ograf_get_project include: ["patterns"]` and `ograf_inspect_scene`
- Content/style: `update_element`, `update_transform`, `update_effects`, `add_effect`,
  `update_effect`, `remove_effect`, `reorder_effects`; effect operations accept
  one layer selector or a persistent canvas `groupId`
- Compositing: `set_layer_mask`; `update_layer` `isMaskOnly` controls source-only output
- Timeline: `set_property_key`, `set_property_track`, `stagger_property_track`,
  `remove_property_key`, `set_transition`, `set_layer_loop` (`remove: true` removes the clip),
  `set_loop_property_track`, `set_layer_motion`
- Data: `set_data_field`, `remove_data_field`, `set_layer_bindings`, `set_runtime_collection`,
  `remove_runtime_collection`
- Actions: `set_custom_action`, `remove_custom_action`
- Several layers at once: `update_element`, `update_transform`, `update_layer`,
  `set_property_track` and `set_layer_motion` take `layerIds` or a `layerNamePattern` in place of
  one layer and apply the same change to each

A `set_` operation creates its item, or changes the one its ID or key names.

`add_layer.kind`: `rectangle`, `ellipse`, `chart`, `text`, `image`, `path`, `donut`, `star`, `polygon`,
`pattern`, `image-sequence`, `lottie`. IDs are in `summary.generatedIds`. Embed Bodymovin JSON in
`element.animationData`. Audio, video, and live sources use composition Media Cues.

Omitted `transform` creates 200 × 200 rectangles/ellipses. Set width/height for panels/ovals;
later edits are independent.

`update_layer` `semantics` sets role, normalized tags and intent without pixel changes. Recipes return
complete layer/field/group maps and linked components (`asComponent:false` for independent layers).
See [broadcast recipes](./broadcast-recipes.md) for ticker, clock/timer, countdown, materials, motion
and compatibility. Legacy `text.crawl` remains; new tickers use native mixed content.

`set_test_rundowns` saves named authoring-only `{id,name,rows:[{id,values}]}` lists keyed by field
ID. Data → Test data imports and checks rows; Preview & Export plays their Take, Update and Out.
Rows stay in `.ogs` and never enter the exported schema or runtime.

`create_repeater` takes one or more source `layerIds`, at least two item records, direction, and gap.
It materializes finite grouped copies and independently cloned fields, adds semantic item/index tags,
and returns complete mappings. It is an authoring recipe, not a runtime collection component.

Use `set_runtime_collection` with an object array (`fieldId` or unique `fieldKey`) and a
contiguous prototype (`groupId`, ordered `layerIds` or exact `layerNames`). Set `offsetPerItem`,
capacity 1–100 (field `maxItems`) and truncate overflow. Bind layers with item-relative
`sourcePath`. Use `itemKeyPath` for stable keys and animated slot changes, `sortPath` and
`sortDirection` for ordering, and `pageSize` with zero-based `page` for paging. Bindings
follow the original item. Remove the collection before deleting or ungrouping its prototype.

Operations targeting one layer accept either `layerId` or exact `layerName`; never pass both. Name
ambiguity is rejected with matching IDs. `stagger_property_track` accepts ordered `layerIds` or a
`layerNamePattern` with `*`, resolved in document paint order. Exact `layerName` and `fieldKey`
selectors see matching entities created earlier in the same atomic batch.

`update_transform` and `update_effects` default to `scope: "authored"`, writing each lifecycle frame.
Use `scope: "frame"` and a required `frame` for one-frame animation changes.

For a post-process shader use `add_effect effectType:"shader"` with complete `patch.shader`; its
`iChannel0` is the preceding stack output, so omit `inputImage`. Update by returned effect ID. See
[effects-stack.md](./effects-stack.md#shader-effect).

Pass `groupId` instead of `layerId`/`layerName` to any effect operation for a persistent canvas
group. One stable effect ID is materialized on every member; member-only effects remain independent,
and group reorder changes only shared entries.

`update_layer` `blendMode` accepts `normal`, `multiply`, `screen`, `overlay`, `darken`, `lighten`,
`color-dodge`, `color-burn`, `hard-light`, `soft-light`, `difference`, or `exclusion`. The value is a
static layer property. It composites only with lower layers inside the isolated OGraf composition,
not with editor chrome, transparency checkerboards, or an external renderer/video background.

`set_property_key` requires a layer selector, `property`, integer `frame`, and numeric `value`. Optional `easing` applies to the incoming segment. Optional `curve` is `{x1,y1,x2,y2}`; pass `curve: null` to remove a custom curve. Use the returned property-key ID for later move/easing/remove operations.

`set_property_track` takes one layer/property and `keys: [{frame,value,easing?,curve?}]`.
`replace: true` is the default; false merges keys by frame. `stagger_property_track` applies the
same template to ordered `layerIds`, shifting each subsequent layer by `frameOffset`. Both expand
inside the existing atomic batch and return generated property-key IDs.

`set_layer_loop` creates or updates one local clip on a layer. Set `activation` to
`{type:"lifecycle"}` for on-air ambient motion or `{type:"step",stepKeyframeId}` for one pausable
Step. `durationFrames` is the local ruler length, `phaseOffsetFrames` offsets phase, and
`repeatCount: null` repeats indefinitely. `set_loop_property_track` takes the same numeric key
shape as `set_property_track`, but frames must remain inside the loop's local range. Different
properties may use different incoming easing while sharing the clip duration. Use
`set_layer_loop` with `remove: true` to remove the complete clip.

`add_asset` accepts a supported image/font/source MIME type and base64 payload without a data-URI
prefix. Use its returned ID as `asset:<id>` in image `src`, sequence frames, and image-url defaults.
Optional font family/weight/style, safe package path, and license metadata remain editable with
`update_asset`; identical payloads reuse one registry entry. `remove_asset` refuses referenced
image/sequence/default-value assets unless `force: true` clears those references atomically;
removing an in-use font reports fallback risk.

`ograf_import_asset` avoids client-side base64 transport for one workspace-confined image, font,
CSS, or text file and commits it through the same asset operation. Files are limited to 32 MiB.
With `paths` (`mode: "svg-bundle"`) it accepts up to 64 workspace paths containing exactly one SVG and selected
companion CSS/images/fonts. It rejects duplicate base names, limits each file to 32 MiB and the
bundle to 64 MiB, embeds relative dependencies into one SVG asset, registers discovered fonts, and
commits all assets atomically.

Lifecycle mutation is explicit: use `set_lifecycle_keyframe` with `name` for labels
and `frame` for bounded adjacent-transition retiming, and `remove_lifecycle_step` only
for pausable Steps. Start cannot move and Start/End cannot be removed. Treat stranded-key warnings
as actionable; lifecycle edits never silently move layer property keys.

Use `group_layers` (2+ layerIds, optional name) to nest intact groups. Inspect `layerGroups`.
Use `update_layer_group` for flags, `move_layer_items` for order or membership and
`ungroup_layers` to promote children. Parenting stays separate.

`save_component` links originals. Use `scope:set` to share. `instantiate_component` defaults to
`linked:true`. Use false for copies and `instanceId` for continuity. Use
`update_component_layer componentId,sourceLayerId,patch` or
`update_component_field componentId,fieldId,patch` for source edits.
`save_component componentId,layerIds` promotes an instance and adopts children, preserving
IDs, animation, bindings and overrides. `reset_component_overrides layerIds,paths?` restores
inheritance (omit paths for all). `make_component_unique instanceId,name?` creates a private
asset. Refresh preserves overrides. Retarget consumers including Transitions before removal.

`apply_style_pack` copies or refreshes editable Brand Kit tokens from `news`, `sports`,
`entertainment` or `documentary`. Optional semantic binding returns the affected layers.
Token edits rematerialize consumers. Color targets include `fill.stops[N].color` and
`dropShadowColor`, preserving timing and alpha. Text also takes `strokeColor` and
`strokeWidth`. Removing a used token requires `force:true` and preserves materialized values.

Manage unique public IDs with the custom-action operations.
A finite layer clip may activate from `{type:"customAction",customActionId}`; its object payload
updates data fields before matching clips play and settle. The manifest publishes their longest
duration. This is declarative and does not authorize arbitrary JavaScript.

`duplicate_group` accepts `source.groupId`, `source.parentId`, or raw `source.layerIds`. It creates
independent copies with fresh groups and returns source→copy layer/field mappings. Transform offsets
change every x/y key. Frame offsets shift non-lifecycle authored keys cumulatively while keeping
Start/Step/End compatibility keys anchored; genuine authored keys outside the duration reject the
transaction. `namePattern` supports `{n}` and optional `{name}`. `labelRewrite` performs a literal
source→replacement rewrite with `{n}` expansion across layer names, text content, field labels, and
string defaults. `bindings` is `share`, `clone`, or `clear`; cloning requires a collision-free
literal `fieldKeyRewrite`. Copies do not remain linked to later source edits.

`add_layer`, `set_data_field`, `add_asset` and duplication return stable IDs in top-level `results` and in
the existing summary. The primary text response also includes them for clients that do not expose
structured content. Dry-run IDs describe only the projected transaction and are not reserved.

Inspect applicable tracks. Transforms include `x`, `y`, `width`, `height`, `rotation`, `opacity`
and `transformOriginX/Y`. Other channels include `scale`, `clipLeft/Right/Top/Bottom`, `blur`,
`dropShadowOpacity`, `dropShadowOffsetX/Y`, `dropShadowBlur`, `motionPathProgress`, pattern
`revealThreshold`, text/path `strokeWidth` (nonnegative), effect, modifier and shader parameters
and zero-based `fill.stops[N].offset` (0–1). Stroke color is static.

For image sequences, `element.startFrame` delays automatic playback while holding image 1.
Key `sourceFrame` on the main timeline using **one-based** image numbers. Equal keys hold,
descending values reverse. Remove all Source Frame keys to restore automatic start, FPS
and Loop. See the [sequence example](./examples.md#image-sequence-timing).

`set_composition_layout` sets rulers, safe overlays, snapping, grid/threshold, bounds,
overflow and editor-only `presentationBackground`. Use `none`, `big-buck-bunny` or
`still-image` plus `presentationBackgroundImageSource`. Embed local files in Studio.
Guides use `axis` (vertical or horizontal) and `position` and receive generated IDs.

Unlock before editing. `set_layer_layout` sets locks, group/parent IDs, constraints,
`transformChildren`, `clipChildren` and `autoLayout`. Flow direct children in paint order.
Set direction (none, horizontal or vertical), nonnegative gap and padding, alignment
(start, center, end or stretch), hugWidth/hugHeight, minWidth/maxWidth and collapseHidden.
Auto-size text contributes measured bounds. Clipping follows the parent's animated bounds,
rotation, origin and rectangle radius (one number or topLeft/topRight/bottomRight/bottomLeft).
Child rotation remains independent unless transform inheritance is enabled. Duplication
remaps parents. Normal parent translation and composition resizing bake into tracks.

`set_layer_visual_rules` replaces ordered rules. Data rules (default `trigger`) need an existing
`fieldId`; compare with `value` or `compareFieldId`, and add `conditions` combined by `match`.
`data`/`hover` are states that revert; other pointer and playout triggers are events whose
results persist, optionally after `delayFrames`. State actions take `targetLayerId` or
`targetGroupId`, and `transitionFrames`. Details: [visual rules](./visual-rules.md).

`set_timeline_group` without `groupId` accepts at least two existing `layerIds`, plus optional `name` and
`#RRGGBB` `color` (either case), and returns a stable timeline-group ID. Prefer one named/color-coded group for
each coherent component when a composition has many related layer rows. A layer belongs to at most
one timeline group; creating a new one moves its members out of earlier groups and removes groups
left empty. Pass `groupId` with `name` or `color` to change a group, and with
`layerIds: []` to ungroup it. These operations change only editor/MCP timeline
organization: they never change layer order, animation tracks, canvas `groupId`, or compiled OGraf
output. Inspection exposes `layout.timelineGroups`; `layout.timelineFolders` remains a deprecated
source-storage compatibility field.

Rectangle, ellipse, path and pattern `fill` accepts either a color string or
`{type:"linear"|"radial"|"conic",angle,stops:[{offset,color,opacity}]}`. Require at least two stops;
offset and opacity are in 0..1. Use a `gradient` data field for the complete paint, or a `color`
field for `fill.stops[N].color`. Animate an existing stop position through `set_property_key`,
`set_property_track`, or `stagger_property_track` with property `fill.stops[N].offset`.

`set_layer_bindings` replaces ordered rows. Use `fieldId` or unique `fieldKey` and
`targetProperty` once per target. Preserve other rows when editing. Designer changes
synchronize bound defaults or active mappings.

`set_data_field` addresses `fieldId` or unique `fieldKey`, updating key/label/default/required.
`exposeToOgraf:false` retains defaults/bindings/Rules internally, excluding public schema/external
updates. Defaults true; omitted updates preserve it. Works on nested properties/items and
shader/component fields. Hidden parents/items hide subtrees/arrays; Required is public-only.
See `bindings.playoutExposure` for full semantics.

Also accepts `fieldType`, `description`, ordered `options:[{value,label}]`, `fileExtensions` and
`constraints:{minLength,maxLength,minimum,maximum,pattern,step,minItems,maxItems}`. Object `properties`
and array `items` recurse. Scalars include integer, duration-ms, percentage, file-path, select and
select-multiple (string-array defaults). Public fields emit GDD hints and JSON Schema. Prefer
`maxLength` on operator-editable text leaves.
`remove_data_field` refuses to orphan bindings and names their layers; `force: true` clears those
bindings atomically and reports them in `summary.clearedBindings`.

### Image lookup

Use `imageLookup:"embedded-name"` on an image `src` binding or Rule property action.
Ticker image items use `items.<itemId>.src`. The first exact resource name or original
filename in that template's saved image order wins, including duplicate names. An unknown
bare name leaves the source unchanged. Explicit sources still work. Omit the option to
use ordinary source values. A binding's `valueMap` takes priority over name lookup.
See [examples and testing](./examples.md#matching-embedded-images).

## Undo and concurrency

- `ograf_undo`, also with `direction: "redo"`, requires the current `expectedRevision`.
- A committed batch is one undo unit.
- A dry run does not increment the revision or change the editor.
- After any other human or agent edit, assume the revision changed and re-read.
- After a conflict, call `ograf_get_project` with `view: "changes"` for a compact history before consciously rebasing.

## Shaders and visual patterns

Use the compact `shaders`/`tiling` capability sections before shader paint or pattern work.
[Shader and pattern workflows](./shaders-and-patterns.md) documents complete paint patches,
pragma-driven fields, independent parameter tracks, preset patches, and UI-only import/library
conveniences. Pattern presets are ordinary `set_tiling_pattern.patch` data.

## Session reset

`ograf_create_project` with `mode: "reset"` requires `confirm: true` and the current `expectedRevision`. It replaces the
session with a fresh project as one undoable transaction. `keepDataFields: true` preserves field
definitions only; layers and bindings are removed.

Use `ograf_delete_session` with `confirm: true` to remove an obsolete temporary/smoke-test session.
It cannot delete `editor` and does not remove saved `.ogs` or `.ograf.zip` files.

## Certification and files

- `ograf_certify_project`: exact manifest, package, module, and declared lifecycle certification in
  the browser; optionally choose `realtime`, `non-realtime`, or `dual` output profile.
- `ograf_save_project`: certified standalone JSON `.ogs` plus `<id>_thumb.png` in the same folder,
  using the top-level project `id`, independent of the source filename.
  `thumbnailFrame` overrides and persists the thumbnail frame; omitted uses the project preference
  or first OGraf step (frame 0 if none). The response includes `thumbnailPath` and `thumbnailFrame`.
  Use `set_project_metadata.thumbnailFrame` to set the preference in the editable project, or null
  to follow the first step. Overwrite permission applies to both files.
- `ograf_export_package`: certified `.ograf.zip` or standalone `.html`, selected by the path
  extension, with a named real-time, non-real-time, or dual export profile. Includes a transparent
  `<id>_thumb.png` referenced by `manifest.thumbnails`,
  using the project thumbnail frame or first OGraf step (320 × 180 for 16:9).
  Optional `thumbnailFrame` overrides the frame for this export; null selects the first step.
  The response reports the effective `thumbnailFrame`. Set project metadata separately to persist it.
  The complete package is certified before writing and the editable project stays unchanged.
  ZIP and HTML exports can download missing Google Fonts and include their licenses. Check
  `fontWarnings` for unresolved faces even on success, including for coordinated exports. Tell the
  operator about possible substitution. For custom, offline or dynamically supplied fonts,
  import the licensed files into the project before export and verify the typography again.

Paths must stay under the MCP server's configured workspace root. Both file tools require literal `confirm: true`; existing files also require `overwrite: true`.

The MCP file tools do not import or reverse-engineer an existing `.ograf.zip`. For that request, use
the visible editor's **Import OGraf** command and preserve its best-effort recovery report. Never
execute an imported third-party `main.js` merely to make conversion appear more complete.

Use `ograf_export_package` with `scope: "set"`, the current set revision, explicit profile/path,
`confirm:true`, unique `operationId`, and authorized overwrite choice. Follow the snapshot,
recovery, and graph-inclusion rules in [template sets](./template-sets-and-crops.md).
Choose an `.html` path for standalone browser playback or `.ograf.zip` for the playout package.
Separate standalone imports do not verify Reality Hub host coordination; test the coordinated
package in the actual host. Do not claim Windows runtime validation from cross-compilation.

`ograf_export_video` writes one template to a workspace `.webm` through the connected editor.
Pass `confirm:true` and a fresh `operationId`. Repeating the ID waits for or returns that export.
`holdSeconds` defaults to 3 per Step, `transparent:false` fills the background, and
`maxDimension` or `bitrate` control output size. `blackFrameAtStart` and `blackFrameAtEnd`
each add one black frame when true (both default false). For movies above 64 MiB or loose
PNG frames use [File → Export Video](./template-sets-and-crops.md#export-video).
See [Export OGraf](./template-sets-and-crops.md#export-ograf) for ZIP, HTML, NLE and set scope.

`ograf_export_package` emits typed color defaults and
coordinated state presets as GDD's canonical lowercase hex, including nested object/array values.
Editable source values retain their original spelling.
