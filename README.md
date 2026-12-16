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
- EPS, JPG, PNG, and SVG export; transparent PNG and individual or batch ZIP downloads.
- Stock marketplace, print-ready, and web/UI presets; save custom presets locally.
- RGB and simple CMYK conversion, EPS compatibility options, sizing, and minimum file-size controls.
- Searchable/filterable queue, file selection, error handling, and retry.
- Local conversion history with reopen, dark/light themes, and keyboard shortcuts.

EPS export supports vector paths and basic shapes, gradients, clips, and common SVG styles. Text, raster images, masks, and filters are not exported to EPS; convert text to outlines in your editor first. CMYK is a simple conversion, not a color-managed workflow. JPG previews are flattened onto white; PNG can preserve transparency. The app does not provide accounts, cloud sync, or AI generation.

## Tests

```sh
npm test
```

The browser tests use Puppeteer and a bundled Chromium binary. They cover the live editor, presets and persistence, conversions, transparent PNG, invalid files, ZIP structure, history, and mobile layout. The Manrope font is bundled locally under the SIL Open Font License (see `assets/OFL.txt`).
