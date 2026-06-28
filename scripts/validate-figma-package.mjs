import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import assert from "node:assert/strict";
import vm from "node:vm";
import * as esbuild from "esbuild";
import JSZip from "jszip";

const validator = await loadValidator();
const layerPlan = await loadLayerPlan();
const packagePaths = process.argv.slice(2);

if (packagePaths.length === 0) {
  await runSmokeCheck();
} else {
  let hasErrors = false;
  for (const packagePath of packagePaths) {
    const result = await validateZipPackage(packagePath);
    printResult(basename(packagePath), result.validation);
    printImageDimensionResult(result.imageDimensions);
    printLayerPlanResult(result.layerPlan);
    hasErrors ||= !result.validation.ok || result.imageDimensions?.ok === false || result.layerPlan?.ok === false;
  }
  if (hasErrors) {
    process.exitCode = 1;
  }
}

async function loadValidator() {
  return loadBundledModule("src/packageValidator.ts");
}

async function loadLayerPlan() {
  return loadBundledModule("figma-plugin/src/layerPlan.ts");
}

async function loadBundledModule(entryPoint) {
  const bundle = await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    write: false,
    platform: "node",
    target: "es2020",
    format: "esm",
    logLevel: "silent",
  });
  const code = bundle.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
}

async function validateZipPackage(packagePath) {
  const zip = await JSZip.loadAsync(await readFile(packagePath));
  const validation = await validateZip(zip);
  const imageDimensionResult = validation.ok ? await validatePngDimensionsFromZip(zip) : null;
  const layerPlanResult = validation.ok ? await validateLayerPlanFromZip(zip) : null;
  return {
    validation,
    imageDimensions: imageDimensionResult,
    layerPlan: layerPlanResult,
  };
}

async function validateZip(zip) {
  const manifestFile = zip.file("manifest.json");
  if (!manifestFile) {
    return validator.validateSlicePackage(null, Object.keys(zip.files).sort());
  }

  let manifest;
  try {
    manifest = JSON.parse(await manifestFile.async("string"));
  } catch {
    return validator.validateSlicePackage(null, Object.keys(zip.files).sort());
  }

  return validator.validateSlicePackage(manifest, Object.keys(zip.files).sort());
}

async function validatePngDimensionsFromZip(zip) {
  const issues = [];
  try {
    const manifestFile = zip.file("manifest.json");
    if (!manifestFile) {
      throw new Error("missing manifest.json");
    }
    const manifest = JSON.parse(await manifestFile.async("string"));
    const expectedSourceWidth = Math.max(1, Math.round(manifest.source.width));
    const expectedSourceHeight = Math.max(1, Math.round(manifest.source.height));
    const checks = [
      {
        path: manifest.assets.sourceBackground,
        width: expectedSourceWidth,
        height: expectedSourceHeight,
      },
      {
        path: manifest.assets.cleanBackground,
        width: expectedSourceWidth,
        height: expectedSourceHeight,
      },
      ...manifest.slices
        .filter((slice) => slice.enabled !== false)
        .map((slice) => ({
          path: layerPlan.getSliceAssetPath(slice, manifest.assets.slicesDir),
          width: Math.max(1, Math.round(slice.width)),
          height: Math.max(1, Math.round(slice.height)),
        })),
    ];

    for (const check of checks) {
      const entry = zip.file(check.path);
      if (!entry) {
        issues.push(`${check.path}: missing PNG`);
        continue;
      }
      const size = readPngSize(await entry.async("uint8array"));
      if (!size) {
        issues.push(`${check.path}: invalid PNG header`);
        continue;
      }
      if (size.width !== check.width || size.height !== check.height) {
        issues.push(`${check.path}: expected ${check.width}x${check.height}, got ${size.width}x${size.height}`);
      }
    }

    return {
      ok: issues.length === 0,
      checkedCount: checks.length,
      issues,
    };
  } catch (error) {
    return {
      ok: false,
      checkedCount: 0,
      issues: [error instanceof Error ? error.message : "PNG dimension check failed"],
    };
  }
}

async function validateLayerPlanFromZip(zip) {
  try {
    const manifestFile = zip.file("manifest.json");
    if (!manifestFile) {
      throw new Error("missing manifest.json");
    }
    const manifest = JSON.parse(await manifestFile.async("string"));
    const assetPaths = new Set([
      manifest.assets.cleanBackground,
      manifest.assets.sourceBackground,
      ...manifest.slices
        .filter((slice) => slice.enabled !== false)
        .map((slice) => layerPlan.getSliceAssetPath(slice, manifest.assets.slicesDir)),
    ]);
    const assets = [];

    for (const path of assetPaths) {
      const entry = zip.file(path);
      if (!entry) {
        throw new Error(`missing asset bytes: ${path}`);
      }
      assets.push({ path, bytes: await entry.async("uint8array") });
    }

    const plan = layerPlan.buildFigmaLayerPlan(manifest, assets);
    return {
      ok: true,
      frame: plan.frame,
      layerCount: plan.layers.length,
      importedSliceCount: plan.importedSliceCount,
      skippedSliceCount: plan.skippedSliceCount,
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Figma layer plan failed",
    };
  }
}

async function runSmokeCheck() {
  const validZip = buildFixtureZip();
  const validResult = await validateZip(validZip);
  printResult("fixture-valid.zip", validResult);

  const missingSliceZip = buildFixtureZip({ omitSlice: true });
  const missingSliceResult = await validateZip(missingSliceZip);
  printResult("fixture-missing-slice.zip", missingSliceResult);

  const hiddenSliceZip = buildFixtureZip({ includeHiddenSlice: true, omitHiddenSlice: true });
  const hiddenSliceResult = await validateZip(hiddenSliceZip);
  printResult("fixture-hidden-slice.zip", hiddenSliceResult);

  const allHiddenZip = buildFixtureZip({ allHiddenSlices: true, omitSlice: true, omitHiddenSlice: true });
  const allHiddenResult = await validateZip(allHiddenZip);
  printResult("fixture-all-hidden.zip", allHiddenResult);
  const oversizedZip = buildFixtureZip({ oversizedSource: true });
  const oversizedResult = await validateZip(oversizedZip);
  printResult("fixture-oversized-source.zip", oversizedResult);

  const validDimensionsResult = await validatePngDimensionsFromZip(validZip);
  printImageDimensionResult(validDimensionsResult);
  const badDimensionsResult = await validatePngDimensionsFromZip(buildFixtureZip({ badSliceDimensions: true }));
  printImageDimensionResult(badDimensionsResult);

  if (
    !validResult.ok ||
    missingSliceResult.ok ||
    !hiddenSliceResult.ok ||
    allHiddenResult.ok ||
    allHiddenResult.summary.sliceCount !== 0 ||
    oversizedResult.ok ||
    !oversizedResult.errors.some((issue) => issue.code === "figma-source-too-large") ||
    !validDimensionsResult.ok ||
    badDimensionsResult.ok
  ) {
    process.exitCode = 1;
    return;
  }

  runLayerPlanSmokeCheck();
  runPluginUiPreflightSmokeCheck();
  await runPluginRuntimeSmokeCheck();
  console.log("Package validator smoke check passed.");
}

function runLayerPlanSmokeCheck() {
  const manifest = buildFixtureManifest();
  manifest.slices.push({
    id: "slice_hidden",
    name: "hidden slice",
    kind: "card",
    assetPath: "slices/slice_hidden.png",
    x: 10,
    y: 20,
    width: 40,
    height: 50,
    enabled: false,
    transparent: false,
    eraseFromBackground: false,
    confidence: 1,
  });

  const assets = [
    "background/source-image.png",
    "background/clean-background.png",
    "slices/slice_01.png",
    "slices/slice_02.png",
    "slices/slice_hidden.png",
  ].map((path) => ({ path, bytes: fixturePngBytes() }));
  const plan = layerPlan.buildFigmaLayerPlan(manifest, assets);

  assert.equal(plan.frame.name, "Image2 UI - fixture");
  assert.equal(plan.frame.width, 900);
  assert.equal(plan.frame.height, 1600);
  assert.equal(plan.layers.length, 3);
  assert.equal(plan.importedSliceCount, 2);
  assert.equal(plan.skippedSliceCount, 1);
  assert.equal(plan.layers[0].role, "background");
  assert.equal(plan.layers[0].locked, true);
  assert.equal(plan.layers[0].metadata.role, "background");
  assert.equal(plan.layers[0].metadata.designId, "fixture_design");
  assert.equal(plan.layers[1].name, "slice_01");
  assert.equal(plan.layers[1].x, 80);
  assert.equal(plan.layers[1].y, 120);
  assert.equal(plan.layers[1].metadata.sliceId, "slice_01");
  assert.equal(plan.layers[1].metadata.transparent, "true");
  assert.equal(plan.layers[2].path, "slices/slice_02.png");

  assert.throws(
    () =>
      layerPlan.buildFigmaLayerPlan(
        manifest,
        assets.filter((asset) => asset.path !== "slices/slice_02.png"),
      ),
    /Missing slice asset: slices\/slice_02\.png/,
  );

  console.log("Figma layer plan smoke check passed.");
}

function runPluginUiPreflightSmokeCheck() {
  const manifest = buildFixtureManifest({ includeHiddenSlice: true });
  const assets = [
    "background/clean-background.png",
    "slices/slice_01.png",
    "slices/slice_02.png",
  ].map((path) => ({ path, bytes: Array.from(fixturePngBytes()) }));
  const plan = layerPlan.buildFigmaLayerPlan(manifest, assets);

  assert.equal(plan.importedSliceCount, 2);
  assert.equal(plan.skippedSliceCount, 1);
  assert.equal(plan.layers.length, 3);

  assert.throws(
    () =>
      layerPlan.buildFigmaLayerPlan(
        manifest,
        assets.filter((asset) => asset.path !== "slices/slice_02.png"),
      ),
    /Missing slice asset: slices\/slice_02\.png/,
  );

  console.log("Figma plugin UI preflight smoke check passed.");
}

async function runPluginRuntimeSmokeCheck() {
  const { figma, records } = createMockFigmaRuntime();
  const context = vm.createContext({
    figma,
    __html__: "<main>plugin ui</main>",
    Uint8Array,
    Array,
    Map,
    Math,
    Error,
  });
  const bundle = await esbuild.build({
    entryPoints: ["figma-plugin/src/code.ts"],
    bundle: true,
    write: false,
    platform: "browser",
    target: "es2020",
    format: "iife",
    logLevel: "silent",
  });

  vm.runInContext(bundle.outputFiles[0].text, context);

  const manifest = buildFixtureManifest({ includeHiddenSlice: true });
  const assets = [
    "background/source-image.png",
    "background/clean-background.png",
    "slices/slice_01.png",
    "slices/slice_02.png",
  ].map((path) => ({ path, bytes: Array.from(fixturePngBytes()) }));

  await figma.ui.onmessage({ type: "open-workspace" });
  assert.equal(records.externalUrls.at(-1), "http://localhost:5173/");
  assert.equal(records.uiMessages.at(-1).type, "workspace-opened");

  await figma.ui.onmessage({ type: "import-package", manifest, assets });

  assert.equal(records.showUI.html, "<main>plugin ui</main>");
  assert.equal(records.showUI.options.width, 430);
  assert.equal(records.showUI.options.height, 640);
  assert.equal(records.showUI.options.themeColors, true);
  assert.equal(figma.currentPage.children.length, 1);

  const frame = figma.currentPage.children[0];
  assert.equal(frame.type, "FRAME");
  assert.equal(frame.name, "Image2 UI - fixture");
  assert.equal(frame.width, 900);
  assert.equal(frame.height, 1600);
  assert.equal(frame.clipsContent, true);
  assert.equal(frame.fills.length, 0);
  assert.equal(frame.children.length, 3);
  assert.equal(frame.pluginData.image2_role, "frame");
  assert.equal(frame.pluginData.image2_designId, "fixture_design");
  assert.equal(frame.pluginData.image2_sourceSize, "900x1600");

  const [backgroundNode, firstSliceNode, secondSliceNode] = frame.children;
  assert.equal(backgroundNode.type, "RECTANGLE");
  assert.equal(backgroundNode.name, "background_clean");
  assert.equal(backgroundNode.locked, true);
  assert.equal(backgroundNode.x, 0);
  assert.equal(backgroundNode.y, 0);
  assert.equal(backgroundNode.width, 900);
  assert.equal(backgroundNode.height, 1600);
  assert.equal(backgroundNode.fills[0].type, "IMAGE");
  assert.equal(backgroundNode.pluginData.image2_role, "background");
  assert.equal(backgroundNode.pluginData.image2_assetPath, "background/clean-background.png");

  assert.equal(firstSliceNode.name, "slice_01");
  assert.equal(firstSliceNode.locked, false);
  assert.equal(firstSliceNode.x, 80);
  assert.equal(firstSliceNode.y, 120);
  assert.equal(firstSliceNode.width, 240);
  assert.equal(firstSliceNode.height, 160);
  assert.equal(firstSliceNode.pluginData.image2_role, "slice");
  assert.equal(firstSliceNode.pluginData.image2_sliceId, "slice_01");
  assert.equal(firstSliceNode.pluginData.image2_assetPath, "slices/slice_01.png");
  assert.equal(firstSliceNode.pluginData.image2_transparent, "true");
  assert.equal(firstSliceNode.pluginData.image2_eraseFromBackground, "true");
  assert.equal(secondSliceNode.name, "slice_02");
  assert.equal(secondSliceNode.x, 100);
  assert.equal(secondSliceNode.y, 420);
  assert.equal(secondSliceNode.pluginData.image2_sliceId, "slice_02");

  assert.equal(figma.currentPage.selection.length, 1);
  assert.equal(figma.currentPage.selection[0], frame);
  assert.equal(records.scrolledTo[0], frame);
  assert.equal(records.uiMessages.at(-1).type, "import-complete");
  assert.equal(records.notifications.at(-1).message, "Imported 2 Image2 layers.");

  const badRuntime = createMockFigmaRuntime();
  const badContext = vm.createContext({
    figma: badRuntime.figma,
    __html__: "<main>plugin ui</main>",
    Uint8Array,
    Array,
    Map,
    Math,
    Error,
  });
  vm.runInContext(bundle.outputFiles[0].text, badContext);
  await badRuntime.figma.ui.onmessage({
    type: "import-package",
    manifest,
    assets: assets.filter((asset) => asset.path !== "slices/slice_02.png"),
  });
  assert.equal(badRuntime.figma.currentPage.children.length, 0);
  assert.equal(badRuntime.records.uiMessages.at(-1).type, "import-error");
  assert.match(badRuntime.records.uiMessages.at(-1).message, /Missing slice asset: slices\/slice_02\.png/);

  console.log("Figma plugin runtime smoke check passed.");
}

function createMockFigmaRuntime() {
  const records = {
    images: [],
    externalUrls: [],
    notifications: [],
    scrolledTo: [],
    showUI: null,
    uiMessages: [],
  };
  const figma = {
    currentPage: {
      children: [],
      selection: [],
      appendChild(node) {
        this.children.push(node);
      },
    },
    ui: {
      onmessage: null,
      postMessage(message) {
        records.uiMessages.push(message);
      },
      resize(width, height) {
        records.uiResize = { width, height };
      },
    },
    viewport: {
      center: { x: 1000, y: 1000 },
      scrollAndZoomIntoView(nodes) {
        records.scrolledTo = nodes;
      },
    },
    createFrame() {
      return createMockNode("FRAME");
    },
    createRectangle() {
      return createMockNode("RECTANGLE");
    },
    createImage(bytes) {
      const hash = `image_${records.images.length + 1}`;
      records.images.push({ hash, bytes });
      return { hash };
    },
    openExternal(url) {
      records.externalUrls.push(url);
    },
    notify(message, options) {
      records.notifications.push({ message, options });
    },
    showUI(html, options) {
      records.showUI = { html, options };
    },
  };

  return { figma, records };
}

function createMockNode(type) {
  return {
    type,
    children: [],
    clipsContent: false,
    fills: undefined,
    height: 0,
    locked: false,
    name: "",
    pluginData: {},
    width: 0,
    x: 0,
    y: 0,
    appendChild(node) {
      this.children.push(node);
    },
    resize(width, height) {
      this.width = width;
      this.height = height;
    },
    setPluginData(key, value) {
      this.pluginData[key] = value;
    },
  };
}

function buildFixtureZip(options = {}) {
  const zip = new JSZip();
  const manifest = buildFixtureManifest(options);

  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  zip.file("background/source-image.png", fixturePngBytes(manifest.source.width, manifest.source.height));
  zip.file("background/clean-background.png", fixturePngBytes(manifest.source.width, manifest.source.height));
  if (!options.allHiddenSlices) {
    zip.file("slices/slice_01.png", fixturePngBytes(240, 160));
  }
  if (!options.omitSlice && !options.allHiddenSlices) {
    zip.file("slices/slice_02.png", options.badSliceDimensions ? fixturePngBytes(1, 1) : fixturePngBytes(300, 76));
  }
  if (options.includeHiddenSlice && !options.omitHiddenSlice) {
    zip.file("slices/slice_hidden.png", fixturePngBytes(40, 50));
  }
  return zip;
}

function buildFixtureManifest(options = {}) {
  const manifest = {
    version: 1,
    designId: "fixture_design",
    exportTarget: "figma",
    layerStrategy: "clean-background-plus-image-slices",
    source: {
      prompt: "fixture",
      mode: "text",
      ratio: "9:16",
      width: options.oversizedSource ? 5000 : 900,
      height: options.oversizedSource ? 5000 : 1600,
      provider: "fixture",
    },
    assets: {
      sourceBackground: "background/source-image.png",
      cleanBackground: "background/clean-background.png",
      slicesDir: "slices/",
    },
    slices: [
      {
        id: "slice_01",
        name: "slice_01",
        kind: "card",
        assetPath: "slices/slice_01.png",
        x: 80,
        y: 120,
        width: 240,
        height: 160,
        transparent: true,
        eraseFromBackground: true,
        confidence: 1,
      },
      {
        id: "slice_02",
        name: "slice_02",
        kind: "button",
        assetPath: "slices/slice_02.png",
        x: 100,
        y: 420,
        width: 300,
        height: 76,
        transparent: false,
        eraseFromBackground: false,
        confidence: 1,
      },
    ],
  };

  if (options.allHiddenSlices) {
    for (const slice of manifest.slices) {
      slice.enabled = false;
    }
  }

  if (options.includeHiddenSlice) {
    manifest.slices.push({
      id: "slice_hidden",
      name: "hidden slice",
      kind: "card",
      assetPath: "slices/slice_hidden.png",
      x: -100,
      y: -100,
      width: -1,
      height: -1,
      enabled: false,
      transparent: true,
      eraseFromBackground: true,
      confidence: 1,
    });
  }

  return manifest;
}

function fixturePngBytes(width = 1, height = 1) {
  const bytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
    "base64",
  );
  bytes.writeUInt32BE(Math.max(1, Math.round(width)), 16);
  bytes.writeUInt32BE(Math.max(1, Math.round(height)), 20);
  return bytes;
}

function printResult(label, result) {
  const status = result.ok ? "OK" : "FAIL";
  const summary = `${result.summary.sliceCount} slices, ${result.summary.fileCount} files`;
  console.log(`${status} ${label} (${summary})`);

  for (const issue of result.issues.slice(0, 6)) {
    const location = issue.path ? ` ${issue.path}` : "";
    console.log(`  ${issue.severity.toUpperCase()} ${issue.code}${location}: ${issue.message}`);
  }

  if (result.issues.length > 6) {
    console.log(`  ...${result.issues.length - 6} more issues`);
  }
}

function printLayerPlanResult(result) {
  if (!result) {
    return;
  }

  if (!result.ok) {
    console.log(`  ERROR layer-plan: ${result.message}`);
    return;
  }

  console.log(
    `  LAYER PLAN ${result.importedSliceCount} slice layers + background (${result.frame.width}x${result.frame.height})`,
  );
}

function printImageDimensionResult(result) {
  if (!result) {
    return;
  }

  if (!result.ok) {
    console.log(`  ERROR png-dimensions: ${result.issues[0]}`);
    return;
  }

  console.log(`  PNG DIMENSIONS ${result.checkedCount} files match manifest`);
}

function readPngSize(bytes) {
  if (bytes.length < 24) {
    return null;
  }
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!signature.every((value, index) => bytes[index] === value)) {
    return null;
  }
  const chunkType = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (chunkType !== "IHDR") {
    return null;
  }
  return {
    width: readUInt32BE(bytes, 16),
    height: readUInt32BE(bytes, 20),
  };
}

function readUInt32BE(bytes, offset) {
  return ((bytes[offset] * 256 + bytes[offset + 1]) * 256 + bytes[offset + 2]) * 256 + bytes[offset + 3];
}
