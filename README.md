# AI Image Generator

Personal Image2 UI slicing tool, developed from the provided video reference.

Current scope:

- Generate UI images from text/image prompts.
- Show generated candidates in a web workspace.
- Choose fixed ratios or a custom 256-4096px width/height for web or app screens.
- Download the active generated source image from the preview canvas.
- Auto-detect editable `slice_xx` layer boxes from image content, with a template fallback.
- Toggle `切图` mode and drag directly on the generated image to create precise slice boxes.
- Manually move, resize, rename, add, and delete slices.
- Hide a slice to exclude it from layered preview, background cleanup, manifest, and Figma package export.
- Zoom the canvas and use keyboard nudges for pixel-level adjustment: arrows move, Alt/Option + arrows resize, Shift changes the step to 10px.
- Toggle grid snapping at 4/8/16px so drawn, moved, and resized slice boxes align cleanly.
- Undo and redo slice edits from the toolbar or with Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z.
- Auto-save the current workspace locally and export/import project JSON for backup or handoff.
- Review slices in the bottom `切图资产` strip with live PNG thumbnails, dimensions, and transparent cutout status.
- Check slice quality before export, including overlap, duplicate names, tiny boxes, low-confidence detection, transparency, and background-cleanup hints.
- Preview the Figma-style layered result before import: clean background plus independent slice PNG layers.
- Download all enabled slices as a lightweight PNG asset zip.
- Export a Figma-ready manifest plus PNG slice package.
- Include `clean-background.png` that removes slices marked for background cleanup.
- Validate package files, slice coordinates, duplicate asset paths, Figma image size limits, and required import assets before handoff.

## Run

```bash
npm install
npm run dev
```

Open:

```text
http://localhost:5173/
```

The local Image2 API runs on:

```text
http://localhost:8787/
```

## Figma Importer Plugin

Build the local Figma plugin:

```bash
npm run plugin:build
```

Then in Figma:

1. Open `Plugins > Development > Import plugin from manifest...`.
2. Select `figma-plugin/manifest.json`.
3. Run `AI Image Generator Importer`.
4. Click `打开 Web 工作台` if you need to generate and slice a new UI image.
5. Choose the zip package exported from the web workspace.
6. Click `导入 Figma`.

The web workspace `导入 Figma` button downloads the Figma package and opens the same handoff checklist.
If a slice is outside the source image or a required file is missing, the web workspace blocks the download and shows the first issue to fix.

The plugin places:

- `background/clean-background.png` as the locked base layer.
- Each `slices/*.png` file as an independent rectangle image layer.
- All nodes inside one Frame sized from `manifest.json`.

The plugin also validates the zip before importing, then shows the frame size and planned layer list so Figma does not receive a partial layer set. Imported Figma nodes keep Image2 plugin data for the design id, asset path, slice id, bounds, transparency, and background-cleanup flags.

## Package Validation

Run the built-in package contract, Figma layer-plan, and plugin runtime smoke checks:

```bash
npm run package:check
```

Validate a real exported zip package:

```bash
npm run package:check -- /path/to/design-figma-package.zip
```

For real packages, the check also reads packaged PNG dimensions, rejects Figma-incompatible image sizes, and builds the same Figma layer plan used by the plugin.

## Image2 Provider

By default the app uses the built-in mock generator so development can continue without a paid model key.

To connect a real Image2 model, copy `.env.example` to `.env` and set:

```bash
IMAGE2_API_URL=https://your-image2-endpoint.example/generate
IMAGE2_API_KEY=your-key
IMAGE2_MAX_IMAGE_BYTES=12582912
```

The local server sends this payload to `IMAGE2_API_URL`:

```json
{
  "prompt": "UI prompt",
  "mode": "text",
  "ratio": "9:16",
  "count": 1,
  "width": 900,
  "height": 1600,
  "referenceImage": "data:image/png;base64,..."
}
```

Accepted provider responses:

```json
{
  "images": [
    {
      "id": "optional-id",
      "url": "https://...",
      "width": 900,
      "height": 1600
    }
  ]
}
```

`url`, `imageUrl`, or `dataUrl` are accepted. If the provider returns an HTTP(S) image URL, or a relative URL from the provider endpoint, the local API downloads it and returns a `data:` URL to the web app. This keeps canvas-based slicing, transparent cutouts, and package export available even when the provider image server does not send browser CORS headers. `IMAGE2_MAX_IMAGE_BYTES` limits those downloaded images.

Base64 responses are also accepted:

```json
{
  "images": [
    {
      "b64_json": "..."
    }
  ]
}
```

Next planned stages:

- Continue tuning transparent cutout quality against more real UI samples.
- Run full manual QA inside the Figma desktop app with real exported packages.
