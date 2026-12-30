# Template sets and crops

## Output layer metadata

Set a standalone template's `outputLayer` through `set_project_metadata` with the numeric project
revision. Set the independent package root with `ograf_update_template_set`, the opaque set revision
and `operation:{type:"set_output_layer",outputLayer:100}`. Read project metadata,
`templateSet.outputLayer` and `templateSet.templates[].outputLayer`. See `templateSets.outputLayers`.

Use a signed safe integer (−9007199254740991 to 9007199254740991). Every profile exports numeric
`v_layer`, even for the default zero. OGraf import trusts this manifest value over embedded source.
Missing or invalid values become zero. Invalid ones raise a `/v_layer` warning.

In Reality Hub the package root controls all coordinated children. Higher layers draw above lower
ones. Equal layers share a replacement target per output channel. This leaves Studio preview and
scene order unchanged. Duplicate and paste retain standalone values. No setting inheritance applies.

In **Output & timing**, **Template → Output layer** is immediate and undoable. **Template Set →
Package output layer** waits for Apply or OK. Save the `.ogs` to persist changes.

## Retained components in coordinated output

A retained component keeps its clock and loop across template switches. Each placement supplies
its own bindings, nested paths, value maps and deliberate removals. Edit live layers using stable
field IDs. Verify the visible controls in Studio and exported playback as well as the library.

## Template set discovery

**File → New…** starts one template. In **Templates**, **New template…** or **Add existing
template…** creates a set retaining the first template. Use **File → Add .ogs Template…** to
insert an editable source. **File → Open…** detects standalone JSON and complete set archives
by content. MCP `ograf_open_project` reads standalone JSON only. Open a set in Studio and
activate a member before editing it. See [portable set storage](#portable-set-storage).

1. Call `ograf_get_capabilities` with `sections:["editor","templateSets","elements"]`. Reload an
   older connected editor if `templateSets.available` is false.
2. Read `ograf_get_template_set` for IDs, inherited settings, shared controls, asset bindings,
   clipboard and opaque `revision`. For bounded `includeProjects:true`, filter by `templateIds:[id]`
   or page with `offset:0,limit:1` and `pagination.nextOffset`. Reads preserve selection and revision.
3. Pass this token to `ograf_update_template_set`. Both structural and current-template edits
   change it. Re-read after conflict or uncertain response. Expired queued requests never run.
4. Use `ograf_get_project` for the active member's **numeric** revision before layer operations.
   Read again after changing active template or defaults.

## Shared Resources

**Resources → Template Set** shows shared components, slots, usage and overrides. **Template**
shows local assets. **Scene Outliner → Shared controls and asset slots** also exposes links.
An asset slot maps one compatible asset per template to a shared file. Turning inheritance off
keeps the local fallback. Components have source layers, linked instances and per-property
overrides. Deleting an inherited key creates an instance-only override. Reset to inherit again.

Before replacing a shared file, **Review replacement** compares old and new sources, local and
inherited bindings and other slots sharing the source. Choose **Replace for all** or **Use only
for this slot**. Apply or Cancel the source selection. Cancel and reopen stale reviews. Re-export
and redeploy existing packages to update them.

`ograf_get_template_set` reports slot bindings, inheritance and metadata without file bytes.
For usage, pass `resourceUsage:{slotIds:[...],componentIds:[...]}` with up to 16 known IDs of
each kind. Page template results as above. Impact includes whole-set counts, up to 32 affected
slot IDs, a truncation flag and related references to review. Some references may stay unchanged.
Component usage includes property and field overrides.

MCP supports `bind_asset` and `set_asset_slot_source`. Changing a slot's source leaves the asset
file intact. Use Studio for creating slots, replacing files, inheritance toggles and impact review.

## Transition Logic

`transitionLogic` version 6 describes lanes (`slots`), template states, shared instances,
timing and routes. Versions 1–5 remain readable. Keep versions and stable IDs intact across
full-definition edits, saves and exports. Archive schema is independent. Older runtimes must
reject unsupported semantics. Shared targets currently use numeric transforms with explicit
instance and source-layer IDs.

Open **Window → Transitions** (also `?pane=transition-logic`). To start a new definition, assign
templates to lanes, choose retained components and house style, then **Create playout**.
Select a lane in **Lanes** to inspect stacked order, templates and automatic morphs.

### Dependencies and admission

**Take out with** sets `parentSlotId`. Independent is the default. Use existing parents and
no cycles. Out animates every active descendant along its own route. Clear removes them
immediately. Both clear active/prepared intent and preserve editorial data. While the parent
leaves, a dependent Take fails. Taking the parent again leaves descendants Off until explicitly
taken. Lifetime, drawing order, layout and admission are separate.

**Take conditions** (v4+) can require fully On lanes or block against lanes preparing, pending,
entering, On or leaving. Parentage alone imposes no On requirement. Admission precedes output
changes and is rechecked before prepared or queued work commits. A failed Take cannot queue or
activate prerequisites. Out and Clear remain available. Clear cancels preparation.

This header needs a headline and stays Off during Breaking. Substitute actual lane IDs.

```json
{
  "admission": {
    "requireOnSlotIds": ["headline"],
    "blockWhileActiveSlotIds": ["alert"]
  }
}
```

Reject missing, duplicate or self IDs, require-On cycles and contradictory requirements.
Check operator, MCP, Rules and exported Takes during preparation, entry and exit, including a
stale Prepare→Take and Clear. Never activate prerequisites to bypass rejection.

**Template presets** (v4+) sets `state.dataDefaults` for declared fields. A state name like
SOURCE, DEVELOPING or BREAKING does not itself change content. Enable field overrides in
the lane map using color pickers or Boolean checkboxes as applicable. Each entry below overrides earlier values.

1. Template defaults
2. State preset
3. Retained edits for that state
4. Explicit request data

Omit `data` to keep preset and retained values. Avoid sending a full template-default object.
Initial and explicit context previews preserve their presets. Use JSON within 64 KiB, 4096 values
and 16 levels. Export checks field keys, types, nested schema and constraints and packages preset
images with their template. Keep guards and presets at v4 or higher even in compatible archives.

**Take out before entering** sets `state.takeOutSlotIds`. Prepare the incoming state, then animate
the listed lanes and their dependents out via their routes. Wait until all are Off before entering.
Other lanes stay On. Same-state updates skip takeover. Out never restores displaced lanes, though
their editorial values remain. Reject missing, duplicate and self targets, including ancestors whose
Out would remove the incoming lane. Reciprocal takeovers are valid. Give Headline its own policy
targeting Breaking for the reverse move. A reverse Take may prepare during exit. Only successful
readiness cancels the opposite pending entry. Failure, Out or Clear releases pending intent and
stale callbacks cannot restore it.

### Layout and timing

`layoutRules:[{id,name,slotId,whenSlotId,sharedOffsets}]` (v2+) reserves space in one lane as
another enters, stays On or exits. Off contributes zero, replacements retain occupancy and
Prepare leaves layout alone. The news example reserves 62 pixels for its ticker until Out.

- Each shared instance belongs to one lane. Sum timed x/y/width/height deltas on the baseline or
  state pose. A leaving lane removes only its contribution. Reject duplicate properties within
  one rule. Verify finite bounds and nonnegative dimensions on **every** pose with all negative
  offsets together, even without optional positive offsets.
- `layoutPhase:{startFrame,durationFrames}` (v3+) sets the reservation window. Nonnegative integers
  must fit the recipe duration. Take reserves and Out releases with recipe easing. Clear releases
  immediately. Switches and updates retain occupancy. Omit for content-opacity timing. The phase
  controls other lanes' offsets independently of `sharedFrames`.
- In **Every moment in this lane**, rows are origins and columns are destinations, including Off.
  Select Take in, Update, Switch or Take out, then **Open on stage** or double-click. Resolution
  order is exact route, wildcard by priority, slot update/default transition, definition default.
- Drag timing bars or edit style, speed, easing and duration. **Make room** and **Restore room**
  map to `layoutPhase`, old content to `outgoingFrames`, new content to
  `incomingStartFrame`/`incomingFrames`, morphs to `sharedFrames`. Reserve space before revealing
  content and restore it after hiding. Per-template overrides copy recipes to isolate changes.
  Expand **Checks and lane coordination → Together on air** for paired lanes. Offsets require
  shared-instance IDs and numeric baselines, even when asset names match.

### Incoming and outgoing content animations (version 5)

Set `incomingAnimation` and `outgoingAnimation` independently. Omit a side to keep its
`contentMotion`/transition-style behavior. The recipe owns `incomingFrames` and `outgoingFrames`.

- `{type:"template"}` plays authored layer tracks without an extra fade.
- `{type:"builtin",motion:{style,direction?,distance?,easing?}}` uses Animate In/Out without duration or offset.
- `{type:"plugin",reference:{id,version,sha256},presetId,parameters?}` pins a data-only preset from
  `definition.animationPresetPlugins`. Use an inspected or human-installed snapshot. Check side,
  rectangle-wrapper support, parameter bounds and enough frames for distinct normalized keys.
  MCP cannot install or trust plugins.

Built-ins and plugins animate non-shared content as one wrapper. They leave source tracks
untouched and do not double-play entrances. Use layer animation for staggered motion. Shared
objects keep morphs and reservations. Same-instance text/score updates skip entrances.

This recipe slides in, then uses the template’s authored exit.

```json
{
  "incomingAnimation": {
    "type": "builtin",
    "motion": { "style": "slide", "direction": "up", "distance": 80, "easing": "cubic-out" }
  },
  "outgoingAnimation": { "type": "template" }
}
```

Selectors and pinned catalogs require v5 or later. Export bakes numeric wrapper tracks, so
playout needs no installed animation pack. Preserve pins on full graph updates.

### Shared objects and transition previews

- **Together on air → Resize objects…** selects a shared object, size and one of nine anchors.
  Relative to the selected template's resting size, the x/y/width/height delta applies to every
  state in the affected lane. Rotation and transform parents are unsupported. The width offset
  can retain authoring metadata `resizeAnchor` (top/center/bottom paired with left/center/right).
  Playback uses numeric offsets. Start/duration adjust the trigger template's enter/exit
  `layoutPhase` for all layout changes on that transition. The recipe extends as needed without
  changing other routes. Reset clears that object's four offsets. **Automatic room** commands
  Move up/Shrink replace the pair's adjustments.
- **Elements that stay on screen → + Keep a component on screen…** adds a Template Set component
  to `sharedInstances` using current baselines. Ownership comes from `slotId`, state `sharedValues`
  or make-room offsets. The Off column sets `initialSharedValues`. Empty state cells inherit Off.
  Unassigned instances appear under **Elements for the whole output**.
- Each valid edit commits immediately as one undoable step. Resolve a legacy draft with **Apply it**
  or **Discard it** first. Check blocking issues at the top. **Turn off playout transitions…**
  removes the definition only, with Undo. Save the set to retain edits.
- **▶ Preview** snapshots the moment with unsaved artwork into **Preview & Export**. Take in/out
  seed the lanes affected by make-room rules. Inspect the combined result, including persistent
  elements, in the pane or fullscreen. Replay after editing. Selecting a template returns to
  ordinary preview. This action leaves MCP live output and certification untouched.
- **Rules** edits object behavior. **+ New rule** creates a data rule on the selected editable
  object or first editable object, adding a condition field if needed. Rule preview uses the
  preview pane. Use **Try on canvas** from the rule menu for simulation. See
  [visual rules](./visual-rules.md) for triggers, explicit targets, action order and timing.
  **Then → Playout** sends Take, Update, Out or Clear through the coordinator. Active playout
  rules require coordinated preview/export. Follow the
  [data forwarding and limits](./visual-rules.md#coordinated-playout-actions).

### Edit the graph through MCP

Use `ograf_update_template_set` with the current set revision and
`operation:{type:"set_transition_logic",definition}`. Send the complete JSON-safe definition with
stable IDs, within 1 MiB, 32768 values and 32 levels. Send `null` to remove it. Removal or a
different definition ID requires `confirm:true`. Editing the same ID does not. Resolve pending UI
drafts first. Validation precedes a single undoable edit. Reload MCP playout to adopt a new snapshot.

Remove referencing states before deleting a template. Shared source edits, including Undo/Redo,
must preserve graph references. Retarget shared instances, template states and resize targets
before removing source layers. Invalid changes fail before altering project, set or history.

`save_component` with `componentId,layerIds` promotes one linked instance and selected independent
layers. Existing layer/field IDs, motion, bindings, masks and placement survive. Newly linked
layers keep their IDs. Other linked instances gain corresponding children with local overrides
intact. An independent-only selection creates a linked source instance. Reject locks, foreign
members or multiple source instances atomically. Query the updated scene for child mappings,
since promoting an existing instance returns no insertion result.

For persistence, set `instantiate_component` with `linked:true` and the same `instanceId` in
different compositions and the graph's `sharedInstances`. IDs must be unique per composition.
Use up to 256 ASCII letters/digits/dots/underscores/colons/hyphens starting with a letter or
digit. Avoid reserved prototype keys. Studio generates layer, field, group and key IDs. Never
supply raw identity maps.

### Coordinated playback

The planner supports readiness, latest-pending requests, immediate Clear and retained graphics.
See [export options](#export-ograf) for package creation and certification.

The exported graphic reads `{slots:{[slotId]:{stateId,data}}}`. An empty `stateId` means Off.
The graphic starts Off. Play takes selected states to its one On-air Step. A second Play goes Out.
`playAction({goto:0})` explicitly reapplies the selection. Stop takes all lanes Out.

- `transition.take` accepts `{slotId,stateId,data?}`. Like `updateAction`, it keeps authored update
  transitions unless the lane uses `updateMode:"in-place"` (v6). See [data connections](./data-connections.md).
- `transition.patch` takes `{slotId,stateId?,data}`. Patch the current graphic without re-entering
  the lane or restarting continuous motion. Data Rules and leaf text effects still run. Reject Off,
  leaving or mismatched states. Scheduled patches replay at recorded times during non-real-time seeks.
- `transition.out` takes `{slotId}`. `transition.clear` takes `{slotId?}`. Omit the ID only when
  clearing every lane.
- `template.action` takes `{slotId,actionId,data?}` for a template action or generated clock command.
  Names are scoped by lane. Start resumes, Pause holds, Reset restores the initial value paused,
  Restart restores it running. System/manual clocks ignore timer commands.
  See [coordinated timers](./clocks-and-timers.md#coordinated-template-sets).
- Timed groups support hold-duration data and `loop.pause`, `loop.resume` and `loop.next` with
  `{slotId,groupId}`. Inspect active IDs in the playout snapshot. Untimed lifecycle loops are excluded.

Use real IDs from the operator guide or manifest. GDD forms label lane and target selects. Schema
`allOf` with `if`/`then` narrows `stateId` to the chosen lane plus Off. Defaults suggest the first
populated lane and its first state. The local Devtool selects a new lane's first state or Off,
preserves deliberate Off within that lane and keeps valid loaded payloads. Clear defaults to
one lane in the form. See `docs/guides/devtool-conditional-actions.md` in the repository.

Action and loop forms list only eligible lanes and default to the first such lane and target.
`actionId`/`groupId` choices span **all** that lane's states. Take the matching template before
triggering its action. The runtime checks the active state, even with a flat union dropdown.
Schema defaults never rewrite submitted values. If no applicable actions or timed loops exist,
the corresponding commands and duration entries are omitted. Preview exposes actions per active lane.

### Startup, readiness and timing

Generated startup choices use stable lane order, leave guarded children Off and avoid conflicting
states. These choices are separate from suggested Take form values. Batch Play validates the
whole final selection and prepares resources before changing output. Wait for required exits and
fully On parents before dependent stages. Missing prerequisites or conflicts leave output untouched.
A superseding command cancels unfinished stages. Individual Take/Prepare still require already-On
prerequisites. Real-time and scheduled playback use the same timing.

On real-time Load, private preparation leaves lanes Off. The first matching Play reuses success
after admission. State/data changes, superseding commands, reload and disposal invalidate it.
Failed preparation falls back to normal readiness/error handling. Invalid selections fail at Play.

The real-time pool holds pristine instances and shared resource probes, up to four entries and
an estimated 64 MiB. Warm-up fires no clocks, events, alarms or Rules and reserves no layout.
A warm entry never grants admission or implies an explicit Prepare. A Take can adopt an unused
instance once. Unactivated probes can return to the pool. Shared live renderers retain their
lifecycle. Misses prepare normally. Load, disposal and owner-document changes invalidate the
pool. Evictions release resources. `getPreparationCacheSnapshot()` reports estimated usage,
limits, activity, hits, misses and evictions for diagnostics only. This is neither a GPU memory
measurement nor an OGraf lifecycle method. Non-real-time replay bypasses the pool.

`skipAnimation:true` removes authored waits. It still requires rendering, resources and GPU
readiness. For a skipped real-time batch Play, independent prepared lanes in a stage share a
coherent readiness pass outside nested Rules dispatch. Each retains request, ready and advance
events. Run Rules in order and check cancellation before dependent stages. Direct Take, animated
playback and non-real-time replay use their normal paths.

Await exact-frame capture and `goToTime` before comparing pixels. Shader draws are asynchronous,
with fences for exact readiness. Verify cold Load→Play and warm replay separately, detached and
mounted in Devtool. Recheck data changes, fit, glyph coverage, Rules and final frames using the
[performance review](./ograf-invariants.md#playback-performance-review).

For `recipe.contentMotion:"authored"`, layers play IN/OUT tracks around their first on-air Step
without an extra fade, including masks and effects. Shared elements morph without replaying IN.
Loops and text effects follow the shared clock. Test scheduled actions and backward/repeated seeks.

Coordinated Rules support data/change, pointer and once-per-entry hover, Play, first-Step, Stop and
custom-action triggers, event delays, local writes, action chains, animated properties and custom
Text FX. Pointer input needs real time. Audio/media cues, shader/media Rule effects, custom-action
loop activation and loops starting on later Steps remain unsupported.

## Template preview

**File → Open Recent** and the welcome screen list the last ten successfully opened files or
URLs on this editor. Reopening validates before replacement and may require fresh file permission.
History stays outside sources and exports.

**Preview & Export** follows the selected **Templates** member. Selecting another member loads
its composition. Editing it rebuilds local preview. Use **Live** for local real-time playback.
Enable **Shared Live** to control the published session. Turning it off leaves external controls
and viewers available. **Rendered** clears the toggle for local exact-time inspection. Keep
this distinction separate from MCP's independent coordinated session below.

Template arrows follow **Templates** order manually, regardless of preserved legacy `presenter`
metadata. Take In/Out play the template lifecycle. Back/Next navigate Steps. In fullscreen,
Left/Right visit Steps before crossing to the previous template's last Step or next template's
first Step. Navigation stops at the ends. Space advances the lifecycle. Inputs keep editing keys.

**Preview** enters fullscreen with controls hidden. Right-click to open/reposition, drag the
header to move, click outside or use D outside inputs to hide and Escape to exit. Checkboxes
edit Booleans and the color picker accepts hex. Only the popup background blurs. Hover or
focus emphasizes the current row. Focused edits isolate it except for list controls. See
[fullscreen controls](./detached-windows.md#fullscreen-controls).

Previewing a transition moment switches to the combined result. Select a template per lane,
Take/Out independently, Pause/Resume, Replay the latest valid definition or Clear all. Other
lanes continue during individual Takes. Operator data stays in this preview. Use
`ograf_get_playout` with `target:"preview"` to inspect it. Only Update is available through
`ograf_control_playout` for this target. Take through Studio first.

## Live playout

For the separate MCP session, discover `templateSets.transitionLogic.livePlayout` and
`editor.playoutReady`. Keep Studio connected. Omit `target`. Loading snapshots the applied graph
and current unsaved edits. This starts Off. Selection changes and authoring edits leave the
snapshot alone until another Load.

1. Read `ograf_get_playout` for `sessionId`, `revision`, states, readiness and recent commands.
2. Send `ograf_control_playout` with that `expectedRevision`, unique `requestId` and one operation.
3. Acknowledgment means admission. Read again until completion, failure or the desired state.
   Retry uncertain requests with the same ID and operation. The last 256 detailed receipts are
   retained. Older IDs are rejected. Progress frames never change this separate playout revision.

- `load` snapshots the open applied set and resets slots to Off. `unload` cancels pending loads
  and disposes output.
- `prepare` takes `slotId,stateId,data?` without changing on-air data. `take` uses `slotId` plus
  optional `preparedRequestId` to consume that exact prepared snapshot, or `slotId,stateId,data?`
  for a direct Take.
- `update` uses `slotId,data` and optional `stateId` as a guard. Use `mode:"in-place"` for feed
  patches. Omit mode or use `"transition"` for authored updates.
- `template-action` takes `slotId,actionId,data?`. Find authored and generated timer commands in
  `templates[].customActions` for the active template.
- `out` needs `slotId`. `clear` accepts an optional `slotId` and clears all if omitted. Clear and
  Unload bypass running transitions.

Limit command JSON to 64 KiB, 4096 values and 16 levels. Check `dataOmitted:true` on large reads.

## Commands

### Settings scopes and storage

Use `editorParity.settingsScopes` in `ograf_get_capabilities` with `sections:["editor"]`.
Search **Settings & Preferences** by scope, category or keyword.

- **File → Preferences → OGraf Studio** saves workspace and export preferences per user.
  Network changes wait for Apply. These settings stay outside source and exported graphics.
- The **Templates** gear opens **Template Set** defaults. Stage output, data transitions,
  canvas/snapping and inheritance until **Apply** or **OK**. Closing discards unapplied drafts.
  Use `set_defaults`, `set_inheritance` or `set_setting_override` through the set tool.
- **Template Settings…** in the template menu or Properties edits composition settings immediately
  with Undo. Use `ograf_apply_operations` with project revision for `set_composition`,
  `set_composition_layout`, `set_project_metadata` and canvas guides.

Closing settings preserves immediate changes. Canvas/source crop temporarily hides settings and
restores drafts on Apply or Cancel. Save the document to persist template and set edits.

### Template-set operations

Send one `operation` per `ograf_update_template_set` call. Choose its `type` below.

- `create` starts a set from the current template with an optional `name`. Replacing an open set needs `confirm:true`.
- `new_template` takes `originalPrompt` and optional `targetTemplateId` and `side:"before"|"after"`.
- `duplicate_template` takes `templateId` and `originalPrompt`.
- `copy_template`, `remove_template` and `activate_template` each take `templateId`.
- `paste_template` uses the clipboard with `originalPrompt` and optional `targetTemplateId` and `side`.
- `rename_template` takes `templateId` and `name`. `rename_set` takes `name`.
- `reorder_template` takes `templateId`, `targetTemplateId` and `side`.
- `undo_remove` restores the last removed template. Removing the final member leaves an empty set.
- `set_defaults` takes a partial `patch` and optional `inheritance:{templateId:boolean}`.
- `set_output_layer` takes the coordinated root's numeric `outputLayer`.
- `set_transition_logic` takes the complete `definition` or null. Follow the graph and draft rules above.
- `set_inheritance` takes `templateId` and `inherit`.
- `set_setting_override` takes `templateId`, `key` and `override` to pin or reset a top-level
  setting or `layout.KEY`. Values stay in the editable child.
- `set_brand_kit` adopts a typed master `brandKit:{name,tokens}`.
- `upsert_brand_token` takes a complete `token:{id,key,name,type,value,description}`.
- `remove_brand_token` takes `tokenId` after unlinking uses.
- `set_brand_token_override` takes `templateId`, `tokenId` and `override`.
- `upsert_brand_style` takes `kind:"typography"|"background"` and a complete `style`.
- `remove_brand_style` takes `kind` and `styleId` after detaching uses and default selection.
- `set_brand_style_override` takes `kind`, `templateId`, `styleId` and `override`.
- `apply_typography` takes active-composition `layerIds` and `presetId` (null detaches).
- `reset_typography_property` takes `layerId` and `property`.
- `set_background_style` takes `styleId` (null restores solid color). Add `asDefault:true` for the set default.
- `set_background_paint` takes a complete `paint` or null to remove the local rich output paint.
- `reset_background` restores inherited selection and paint for the active composition.
- `set_control_value` takes `controlId` and a JSON `value`.
- `bind_control` takes `controlId`, `templateId`, `compositionId` and `fieldId` (null unlinks).
- `bind_asset` takes `slotId`, `templateId`, `compositionId` and `templateAssetId` (null unlinks).
- `set_asset_slot_source` takes `slotId` and `assetId` (null clears).

Removing a template requires authorization and `confirm:true`. Same-set duplicate/paste retains
inherited links with new template/project/composition identities. Names become unique. Rename and
reorder preserve IDs. Cross-set paste defaults to `keep-appearance` with resolved local branding,
canvas and dependencies. Check `transfer` for new IDs, differences and warnings. Studio can undo
a transfer as one operation.

### Review a transfer

1. Read the destination set revision. Call `ograf_review_template_transfer` with
   `source:{kind:"clipboard"}` or `source:{kind:"workspace-file",path,templateId?}`. If the report
   lists `sourceTemplates`, select a member and repeat with its `templateId`. Check policies,
   settings and mappings. Page mapping/dependency metadata with `offset` and `limit`. No file or
   font payloads are returned.
2. Choose `keep-appearance`, `adopt-destination` or `bring-source-branding`. Preserve source canvas
   unless the user wants `inheritSettings:true`. Mappings take `kind,sourceId`,
   `action:"link"|"keep-local"|"import"` and `destinationId` or `destinationKey` as applicable.
   Use `resetOverrides:true` only for an approved mapping. Exact kit import requires shared-kit
   provenance. For standalone sources, keep appearance or map eligible local definitions.
   Matching names/colors cannot establish kit identity.
3. Call `ograf_review_template_transfer` with `step:"preview"` and the returned `planId`,
   `expectedRevision` and `sourceRevision`. Compare representative frames. After user approval,
   call `ograf_commit_template_transfer` once with those identifiers and `confirm:true`.
   Both steps also need `workspaceFile:{path,templateId?}` for file sources. Re-review stale plans.
   Save source and certify output separately.

### Inheritance and Brand Kit

Members inherit canvas size, frame rate, background, render modes, data fades/interruption,
rulers, safe areas, snapping, grid/snap distance and bounds by default. Explicit overrides block
propagation even if values match. Reset to inherit or opt the member out entirely. Resizing
respects constraints and preserves guides, folders, crops and key timing/easing. Media/audio
retain real-time requirements.

**Brand Kit** shows **Template Set** and **This template** scopes, origins and Reset. Read
`inheritBrandKit` separately from `inheritSettings`. A local member (`inheritBrandKit:false`)
uses only the shared definitions listed in `brandKitLinks`. Check those links before master edits.

- `brandKit` tokens cover color, number, text, font family and weight. IDs survive renames.
  Adopt by compatible semantic key. Incompatible key collisions fail atomically. Creating a
  token does not bind layers. `brandKitOverrides` pins member values. Properties or `update_element`
  can mark `designTokenBindings[].overridden:true` while preserving the reset source.
  `bind_design_token` restores a live link. Runtime data and animation keep precedence.
- `brandKit.typography` entries have `{id,name,properties:{fontFamily,fontSize,fontWeight,lineHeight,
letterSpacing,textAlign,textTransform}}`. Track local edits with
  `layer.typographyBinding:{presetId,overrides?:TypographyProperty[]}`. A new preset replaces
  typography-owned primitive links while preserving palette, runs, transforms and animation.
  Edits override only affected properties. Style changes propagate to bound defaults.
- `brandKit.backgrounds` holds `{id,name,paint:Paint}`. Set `defaultBackgroundStyleId:string|null`
  for the main composition or omit it to keep existing selections. Members independently store
  `typographyOverrides`, `backgroundOverrides` and `backgroundOverridden`. Compositions resolve
  `backgroundPaint`, optional `backgroundStyleId` and `backgroundPaintOverridden`. Reset removes
  local pins only. The compiled full-canvas background runs beneath artwork with ordinary shader
  and media clocks. It is not selectable. Media is muted and real-time only. Live sources need
  ZeroDensityHTML. Webcams require explicit startup. Presentation backgrounds are editor-only.

Set sources preserve master/override metadata. Standalone copies and exports include resolved
values, shared fonts/media and notices. Generated CSS exposes typed custom properties for tokens,
typography and static paints. No arbitrary selectors or runtime stylesheet are needed. OGraf renders
shader and media paints.

## Portable set storage

**File → Save** writes the current document. Pick a destination on first save. **Save As…**
changes the destination. Browsers without a native save picker download a copy. **Save Template
Copy…** writes the active member as standalone JSON `.ogs` with an optional thumbnail.

Set `.ogs` files are ZIP archives. Compact storage shares identical font/resource bytes and
component sources once. Studio validates references and hydrates editable members with IDs,
overrides, bindings and animation intact. Keep different payloads distinct even when names match.
Storage pooling creates no editable links. Never use extracted compact member fragments as
standalone templates. Hydrate assets, fonts and components before copying or exporting.

- Schema **6** is the ordinary compact format. Local or selectively linked branding needs **7**.
- Compatible **5** supports older set readers without local member branding. Use a standalone
  copy to preserve one member's resolved appearance. JSON-only readers cannot open set archives.
  Archive compatibility does not downgrade Transition Logic, such as v4 guards or presets.

For MCP writes, use a workspace-confined path and `confirm:true`. Only pass `overwrite:true`
when replacement is authorized. Keep Studio connected.

- `ograf_save_project` with `scope:"template"` writes a certified standalone JSON `.ogs` and
  `<id>_thumb.png`. See [file tools](./tool-workflows.md#certification-and-files).
- `ograf_save_project` with `scope:"set"` takes the opaque `expectedRevision` from
  `ograf_get_template_set` and optional `archiveMode:"compact"|"compatible"` (default compact).
  Studio's worker saves a complete immutable snapshot. An intervening edit rejects the save before
  writing. Read `revision`, `archiveMode`, `schemaVersion`, `archiveBytes`, `templateCount` and
  `sha256` from the result. The tool returns no file payload. Use Studio Save for sets above
  the **64 MiB** compressed transfer limit. Saving a source copy leaves the open name unchanged and does not certify playout.

## Export OGraf

Use **File → Export OGraf…** or **Preview & Export → Export OGraf…**. Keep the editable `.ogs`.
A runtime package cannot recover a complete set. For best-effort single-template recovery,
use **File → Import OGraf** and review the reported losses.

1. **Current template** exports the active composition without the coordinator. This is the
   default for a single member. **Template set** with Transition Logic exports one coordinated
   graphic with referenced templates, shared sources and resources. Match effective cropped
   dimensions and frame rates across states. Resolve pending drafts and unsupported features
   before saving. The Transitions toolbar also offers **Export package…**.
2. Choose **OGraf ZIP**, **Standalone HTML** or **Both files**. Defaults live in
   **File → Preferences → OGraf Studio → Export**. Choose Both for separate ZIP and HTML files.
   An independent set supports a single HTML player with a Template selector in Studio.
   The `.ograf-set.zip` contains one certified ZIP per member. Select **Current template**
   to export only one member. MCP set export still requires Transition Logic.
3. Choose the playout mode and check the thumbnail. **NLE Export (for DaVinci Resolve etc.)**
   selects non-real-time playback and clears the exported composition background. Full-frame
   layers remain. Remove or hide unwanted opaque artwork in a copy and check alpha. Real-time-only
   content such as live media, audio, Media Cues or Functions can block certification.
4. **Save files…** asks for one folder before preparation, even for both files. **Cancel** stops
   preparation or certification. Studio writes after certification, avoids name collisions with
   numbered suffixes and verifies the saved bytes. **Download instead** uses browser delivery.
   Verify the file on disk before reporting success.

Export can embed missing Google Fonts with their licenses. Check warnings for substitutions.
Import licensed custom or offline fonts in advance. Final certification covers the actual files.
The standard `manifest.thumbnails` list references a PNG from the frozen output. A coordinated
`.ograf.zip` also maps discovery **template IDs** to PNGs in `assets/dock-thumbnails/` via
`v_ografDockThumbnails`. Check coverage against `v_ografDiscovery.catalog.templates`, including
the right picture per child. Use each member's saved thumbnail frame or first Step (otherwise
frame 0). A separate HTML-only export need not include this child map.

### MCP package export

Use `ograf_export_package` with a named `profile` (`realtime`, `non-realtime` or `dual`).
The workspace path extension chooses **one** output per call, `.ograf.zip` or `.html`. Explicitly
request each file when both are needed. Use `confirm:true` and the overwrite rule above. Inspect
`fontWarnings` even on success. A non-real-time profile alone does not clear opaque backgrounds.

- `scope:"template"` is the default. Optional `thumbnailFrame` overrides the frame for this
  export. Pass null for the first Step.
- `scope:"set"` requires an applied Transition Logic graph, current set `expectedRevision`,
  explicit profile and unique `operationId`. For a bundle of independent templates use Studio.
  Compilation freezes the graph and unsaved artwork. Pending drafts and edits during certification
  reject the request. The tool verifies transferred bytes, writes transactionally and checks the
  saved hash. Review included state/template IDs and unreferenced templates. Never add states
  silently to force inclusion.
- On an uncertain coordinated response, retry identical arguments with the same operation ID.
  Within this server process (up to 32 operations), retries join ongoing work, recheck completed
  hashes or reuse retained certified bytes after a write failure. Check outcome, stage and details.
  Avoid restarting. After a restart inspect the destination and hash before choosing a new ID.

### Standalone HTML and Nodos

Open the trusted, template- or set-named HTML directly in a browser. It embeds the manifest,
module, assets, prompts and runtime license. Right-click or press **D** to show hidden compact
controls. Dock left or right beside the fitted graphic. For coordinated HTML, use each lane's
**Take** and **Out**, or **Clear All** to animate all lanes out. Global step buttons and arrow
shortcuts are for single templates. Host Play/Stop behavior is unchanged. Only the selected lane template's
exposed fields appear, even before Take. Edit an on-air state or stage **Next** values without
overwriting untouched presets. Selection alone never changes on-air action targets. The lane
owns the form, so avoid a duplicate current-template panel. Standalone and editor-synchronized
previews retain their own forms.

Use solid/checkerboard, image, video or webcam backgrounds and EBU R95 guides (action 3.5%,
title 5%) for preview only. **Show FPS overlay** defaults on. Preview FPS measures browser
cadence and Render FPS counts completed non-real-time samples. Neither measures authored rate or
GPU throughput. Hidden previews reset sampling. Test offline playback in the intended browser
with actual media permissions, graphics support and external sources.

Preserve `licenses/OGRAF-STUDIO-AGPL-3.0.txt` in single and coordinated packages and in both
the independent bundle root and its child ZIPs. Keep separate asset and third-party notices.
The runtime license leaves artwork ownership unchanged.

A compatible ElectroNode can play real-time or Dual standalone HTML on transparent output with
controls hidden. It needs no preset or separate `nodos.html` selection. Inspect `nodos-inputs`
for exposed fields and Nodos textures. Set-wide `nodosTextureSlotLabels` can provide
`displayName`. Route by exact primary name. Test pins and live textures in the actual host.

For an unlocked visual object, **Resources → Media → Use input here** or **Fill → Live input**
edits the fill with Undo. Choose **Nodos input** for `TextureInput1` through `TextureInput16`
or **Other** for a custom tag without a pin. **Start webcam** is separate and explicit.
See [live input types](./media-paints.md#live-input-types).

## Export Video

**File → Export Video…** renders one current template from Start to End at its authored frame rate.
Set dimensions from the cropped output, lock aspect ratio as needed and add hold time per Step.
Loops continue through holds. Transparent background retains alpha wherever artwork permits it.
Keep Studio visible for faster capture.

- **WebM video** outputs VP9 with scheduled Opus audio. Set a target bitrate or Auto. Treat
  file size as an estimate. Odd dimensions pad to even. Optional **Black frame at start** and
  **Black frame at end** each insert one silent opaque frame, even on transparent exports.
- **PNG image sequence** needs folder access in Chrome or Edge. **Save files…** creates a new
  folder and writes separate images starting at `Template Name.0001.png` with exact dimensions.
  No ZIP or audio. Both formats omit live/video media and operator-triggered sounds.
- MCP `ograf_export_video` writes **WebM only**, up to 64 MiB. Provide a workspace `.webm`
  path, `confirm:true` and a unique `operationId`. Retry the same ID for the same movie.
  Options include `holdSeconds` (default 3), `transparent` (default true), `maxDimension`,
  `bitrate`, `blackFrameAtStart` and `blackFrameAtEnd`. Use Studio for PNG or larger movies.

## Authoring prompt history

Studio records accepted user messages automatically in AI Assistant. External MCP clients must
pass the user's nonblank creation request to `ograf_create_project` as `originalPrompt`.

```json
{
  "sessionId": "navy-lower-third",
  "name": "Navy lower third",
  "originalPrompt": "Create a navy lower third."
}
```

Use `originalPrompt` for `mode:"reset"` and the `new_template`, `duplicate_template` and
`paste_template` set operations. Duplicate/paste append to preserved source history. Opening
or importing retains provenance.

On an already-open blank template include this operation in the first revision-checked
`ograf_apply_operations` batch. Use it again for intended follow-up prompts.

```json
{
  "type": "set_project_metadata",
  "authoringPrompt": { "id": "host-message-01", "text": "Create a navy lower third." }
}
```

Use the real request intended for inclusion. Report missing prompts. Exclude credentials, system
instructions, hidden context and unrelated messages. Reuse ID and text when retrying an accepted
prompt with a fresh revision. Give each follow-up a new ID. Editable sources, ZIP manifests and
standalone HTML embed ordered prompts per template. Use **AI Assistant → Saved prompts → Copy**
or open **Authoring prompts** in standalone playback.

## Website playback of exported graphics

Certify and extract the `.ograf.zip` to a web-served folder. Preserve manifest, module and asset
paths. Load `packages/ograf-web-player/ograf-player.js` as a browser module. Follow `demo.html`
and the player README. The player requires a hosted manifest URL, not a source or ZIP.

Call `mountOGrafGraphic({container,manifestUrl,data?,renderCharacteristics?,allowCrossOrigin?})`.
Use the returned `play`, `next`, `stop`, `update`, `action` and `dispose` methods. Mount one
coordinated graphic and read its schema and custom actions for lane controls.

Serve JavaScript MIME types over HTTP(S). Enable CORS only for authorized origins. The player
runs executable code without a sandbox. Use trusted exports or a separate isolated origin with
narrow messaging. Test both package types in the host browser with WebGL, camera/audio permissions
and data sources.

Shader and Media text masks track ancestor inline visibility/display, class and `hidden` changes
and owner-window viewport changes. Remount or reload after visibility changes only from stylesheet
edits, CSSOM or media queries at unchanged viewport size.

## Three crop scopes

Studio edits all crop scopes directly on the canvas with edge/corner handles and a crop toolbar.
Choose **Crop** for selected layers or groups, **Crop Source** in image/media properties, or
**Properties → Composition → Crop Canvas** with no selection. **Enter / Apply** commits one undoable
edit. **Escape / Cancel** discards the draft. Component source editors temporarily hide during source
crop and resume afterward. MCP crop operations use the same model.

**Layer crop.** `set_layer_crop` trims any visual layer without stretching it. The default `coordinateSpace`
is `layer`, with normalized 0..1 `{x,y,width,height}` inside its full frame. `crop:null` resets.

```json
{
  "type": "set_layer_crop",
  "layerId": "layer-id",
  "crop": { "x": 0.1, "y": 0.1, "width": 0.8, "height": 0.8 }
}
```

For a group, use the same canvas-pixel rectangle in one operation per group member with
`coordinateSpace:"composition"` and an explicit `frame`. The renderer retains a rotation-aware local
crop for each member. Crops follow subsequent member transforms and remain independent of wipe tracks.

**Source crop.** images/sequences use `update_element.patch.crop` with normalized fractions, optional
positive `sourceAspectRatio`, and `fit:"contain"|"cover"|"fill"`. `crop:null` resets an image source.
A Media Cue's complete `visual` object can include the same `crop`. Omit it when resetting. Preserve
`targetLayerId`, `fit`, `positionX`, and `positionY` when replacing that object. Source fitting operates
inside the layer's existing frame without rewriting assets.

**Canvas crop.** `set_composition.crop` is a non-empty whole-pixel rectangle inside the authored canvas.
It changes capture/export dimensions and viewport origin. `crop:null` restores full output.

```json
{ "type": "set_composition", "crop": { "x": 100, "y": 50, "width": 1280, "height": 720 } }
```

Use normal revision-checked `ograf_apply_operations` preview/apply for crop batches. Inspect a real
browser composition capture, especially with shaders, live/video content, masks, and effects. SVG-only
rendering cannot establish their pixel parity. Clip/source assets and template output still require
their ordinary validation and certification before file output.
