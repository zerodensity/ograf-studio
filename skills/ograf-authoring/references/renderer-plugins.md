# Versioned chart renderer plugins

Call `ograf_get_capabilities` with `sections:["plugins"]`. Studio supports chart providers,
[data-only animation presets](./animation-plugins.md) and [GLSL shader packs](./shader-plugins.md).
Charts require a provider. New layer kinds, property schemas, runtime animation engines and
per-letter text animation plugins are unsupported. Native text animation remains available.

## Installation and trust

Manage versions, trust, enablement, removal and the new-chart default under **File → Preferences
→ OGraf Studio → Plugins**. The **Plugins** pane's gear, **Manage plugin…** and **Add plugin…**
open that page. Template Set and Template settings list document requirements and uses. Edit
object options in Properties. Local packages use `.ogsplugin.zip`.

Fresh installations include enabled **ZD News Shaders 1**, **ZD News Shaders 2**,
**Broadcast Motion** and **Chart.js** offline. Only pinned bundle and snapshot hashes in this
Studio build grant bundled trust. Included entries stay installed but can be disabled. Chart.js
defaults for new charts unless the user selected another provider or none. Explicit preferences
survive reload. **Retry loading plugins** retries missing bundles while verified packs stay available.

Renderer code runs as page-level JavaScript with access to Studio data. A digest identifies
bytes without proving authorship or safety. MCP cannot grant trust or install plugins. Leave
approval to the operator, including when the template contains the bundle.

**Applications & adapters** groups by adapter ID and separates the declared upstream library
version, publisher and license from the integration's. Verify both. The package contains full
source and notices. API v1 cannot swap raw vendor code independently or implement commercial BYOL.
Update review rejects different IDs and identical bytes, reports component/preset differences
and installs approved versions alongside existing ones.

## Chart selection and playback

1. In **Plugins → Charts**, choose the provider and version before creating from the gallery.
   Icons are optional embedded PNG/WebP metadata. `ograf_get_project` with `include:["plugins"]`
   returns the composition catalog's manifests, digests and byte counts without module source.
2. For `add_layer` with `kind:"chart"`, set `element.provider` to an existing composition
   reference `{id,version,sha256}`. Use an actual catalog reference when changing a provider
   via `update_element`. Never synthesize a snapshot. A null or missing pin means unconfigured.
   Legacy unconfigured charts remain editable but require repair before export.
3. Studio verifies the saved pin and embedded snapshot. For a valid chart it prefers the exact
   enabled, trusted local build. Otherwise it can silently use a verified, enabled, trusted
   **same ID and version** build with a different digest if it supports the preset and all
   required features. Compatible bundled alternatives are preferred. This resolves the render
   snapshot only. It leaves the saved pin intact and grants no trust to unfamiliar embedded code.
4. Studio checks the whole set on open. For blocked charts, direct the operator to the plugin
   mismatch warning. **Trust & Install** approves a reviewed embedded renderer. **Trust & Install
   All** approves all listed bundles, so the operator must trust each one. Neither action changes
   the new-chart default. Use **Enable** for a disabled trusted build, **Locate plugin…** for a
   missing bundle or **Use installed renderer** for an explicit compatible replacement. The
   warning bar remains available for unresolved requirements after dismissal.
5. A usable older build can stay in use. **Use for new charts** leaves existing pins unchanged.
   For an explicit upgrade, review the old/new identities and affected charts in **Preview &
   Export**. Studio checks chart types, features and shared instances in other templates, retains
   explicit provider overrides and the prior saved bundle, and records one undo step. Check visual
   output again even when capabilities match.

Use `remove_plugin` with `kind:"renderer"` and exact `reference:{id,version,sha256}` only for
requested source catalog cleanup. Dry-run first. Retarget layers, guides, collection prototypes
and saved components before removing their provider. This leaves local installations, trust and
previous exports intact.

Editable `.ogs` carries saved renderer source and license. Inspect the actual compiled package
to identify the renderer shipped for playout, especially after same-version resolution. A self-contained
export carries its renderer without a local catalog or CDN and runs under the host's trust policy.
See `docs/RENDERER_PLUGINS.md` in the repository for bundle format and provider API.

## Verification

Capture a held nonzero frame, seek backward and certify the exact package for the requested
playback profile. Initialization may be asynchronous. Subsequent samples must be synchronous
and follow composition frames. Preserve media, effects, bindings and lifecycle behavior.

For moving shader-filled chart marks, check Studio, standalone and coordinated playback, data
updates and backward/repeated non-real-time seeks. Compare raw mark mask, shader coverage and
foreground across raster tile boundaries. Base, coverage and foreground must share a complete
sampled frame. Preserve mark animations, shader fill, geometry and pins while diagnosing artifacts.
Media fills retain their real-time restrictions.

Check transparent gaps on clear, light and dark mattes for tint or doubled fills. Inspect raw
RGBA and composited output. For premultiplied output, zero coverage needs `RGBA(0,0,0,0)`.
Associate RGB exactly once with final alpha after masking and straight-alpha effect math.
Verify partial edge opacity too. Alpha zero alone does not prove RGB is zero.
