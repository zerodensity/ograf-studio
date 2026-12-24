# Editable design imports

In **Resources → Template → Images**, choose **Import editable SVG** or **Import PSD** and
select one or more files. Each becomes a reusable design local to the template. Import leaves
the timeline unchanged. Expand the entry and choose **Add to canvas** for each placement.
Multi-layer placements are grouped, and editing one copy leaves the others unchanged. **Delete**
is available when the design has no uses. The project stores the converted artwork. Retain the
original files separately. **Import Figma JSON** still creates layers directly.

Review the import report, editability and rendered output. After placement, read
`ograf_get_project` again for the current revision and new layer IDs before making edits.

- Editable SVG accepts a bounded, well-formed SVG with a `viewBox` beginning at `0 0` and matching
  viewport dimensions. Supported basic shapes, paths, text and simple linear gradients become
  layers. Text baselines are measured using the browser's installed font and CSS line box;
  minor SVG-versus-HTML rasterization differences can remain. Unavailable fonts or unmeasurable
  text use an explicit image fallback. Unsupported subtrees are preserved as image fallbacks
  when safe; unsupported whole-document structures can require the regular SVG image import.
  Nested SVG/Figma groups share the outer editable group; independent inner group boundaries
  cannot be represented yet and the import report warns about flattening.
  Do not claim fallback pixels are individually editable.
- PSD retains layer stacking and imports supported pixel layers, solid rectangles and simple text
  when its font is available. Unsupported masks, effects, adjustments, clipping or compositing
  use the PSD's merged image. Import fails if a required merged image is unavailable.
  Nested groups may be flattened. Review the warnings before describing which layers are editable.
- Figma requires the OGraf Studio Figma export plugin, available from Resources. Install the
  downloaded plugin through Figma Development and export selected nodes as the versioned OGraf
  interchange JSON; arbitrary Figma JSON is not accepted. Supported simple rectangles, ellipses
  and text using an available font become editable; unsupported nodes use embedded PNG fallbacks.
  Nested groups may be flattened. The importer bounds file size, node count, depth and PNG pixels.

**Import as image** keeps a PNG or SVG as an ordinary image resource. For SVG bundles,
`ograf_import_asset` with `paths` embeds one SVG and its selected companions as **one image
asset** and registers discovered fonts. Use Studio's visible controls for layered PSD, editable
SVG and Figma imports. MCP asset import does not create those editable designs.
