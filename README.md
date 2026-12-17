# VectorForge

A private, browser-based SVG conversion studio. It runs entirely in the browser: artwork, exports, and recent history are not sent to a server. The interface takes inspiration from [W&B OpenUI](https://github.com/wandb/openui)'s live-editing and iterative UI workflow; OpenUI's AI backend is not required or bundled.

## Run

```sh
npm install
npm run dev
```

Open `http://localhost:3000`. The static `index.html` and `svg-to-eps10.html` entry points are identical and can also be served by any static web server. The app has no runtime dependencies or external asset requests.

## Features

- Drag and drop or select multiple SVG files; paste SVG into the workspace.
- Live SVG source editor, preview, zoom, background controls, copy, reset, and SVG download.
- Non-destructive clipping masks: rectangle, ellipse, or rounded shapes with editable bounds and invert; masks are stored in SVG and preserved in EPS/PNG/JPG exports.
- EPS, JPG, PNG, and SVG export; transparent PNG and individual or batch ZIP downloads.
- Stock marketplace, print-ready, and web/UI presets; save custom presets locally.
- RGB and simple CMYK conversion, EPS compatibility options, sizing, minimum file-size controls, and an explicit EPS background (match SVG, transparent, white, black, or custom).
- Searchable/filterable queue, file selection, error handling, and retry.
- Local conversion history with reopen, dark/light themes, and keyboard shortcuts.

Open **Mask** in the artwork editor to preview a rectangle, ellipse, or rounded clipping shape. Edit its position and size in SVG viewBox units, invert it, then choose **Apply mask** to save it or **Remove mask** to restore the artwork. **Reset** returns to the default shape and position; closing the panel or pressing Escape discards unapplied changes.

EPS export supports vector paths and basic shapes, gradients, clipping paths (including object-bounding-box clips), simple black/white SVG masks, and common SVG styles. The EPS artboard uses the SVG `viewBox` width and height when present, even if root width/height differ; otherwise root width/height take precedence, then the first visible painted background rectangle, then the default 300 × 150 viewport. A nonzero SVG origin is translated to EPS `(0, 0)`. Both `%%BoundingBox` and `%%HiResBoundingBox` use `0 0 W H`, including fractional dimensions, and one master clipping path wraps every layer through the final path. Overflowing artwork stays editable but cannot expand the canvas. An explicit **Longest side** scales the artboard uniformly. Solid SVG backgrounds (including full-artboard rectangles) are preserved; choose **Black** or a custom color under **EPS background** when the SVG itself is transparent. The canvas preview background buttons are preview-only and do not change exports. EPS has no opacity, so semi-transparent artwork is flattened onto the detected or selected EPS background (white when none is present). If Illustrator displays only a grayscale thumbnail, disable EPS preview embedding in Advanced options or set the minimum EPS size to zero. Soft or gradient masks, filters, text, and raster images are not exported to EPS; convert text to outlines in your editor first. CMYK is a simple conversion, not a color-managed workflow. JPG previews are flattened onto white; PNG can preserve transparency. The app does not provide accounts, cloud sync, or AI generation.

## Tests

```sh
npm test
```

The browser tests use Puppeteer and a bundled Chromium binary. They cover the live editor, presets and persistence, conversions, transparent PNG, invalid files, ZIP structure, history, and mobile layout. The Manrope font is bundled locally under the SIL Open Font License (see `assets/OFL.txt`).
