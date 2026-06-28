import JSZip from "jszip";
import type { GeneratedDesign, SliceBox, SliceManifest } from "./types";

export interface SlicePackage {
  blob: Blob;
  filename: string;
  manifest: SliceManifest;
  files: string[];
}

export interface SliceAssetsPackage {
  blob: Blob;
  filename: string;
  files: string[];
  sliceCount: number;
}

export function createManifest(design: GeneratedDesign, slices: SliceBox[]): SliceManifest {
  const usedAssetNames = new Set<string>();
  const manifestSlices = getExportableSlices(slices).map((slice) => ({
    ...slice,
    assetPath: getSliceAssetPath(slice, usedAssetNames),
  }));

  return {
    version: 1,
    designId: design.id,
    exportTarget: "figma",
    layerStrategy: "clean-background-plus-image-slices",
    source: {
      prompt: design.prompt,
      mode: design.mode,
      ratio: design.ratio,
      width: design.width,
      height: design.height,
      provider: design.provider,
    },
    assets: {
      sourceBackground: "background/source-image.png",
      cleanBackground: "background/clean-background.png",
      slicesDir: "slices/",
    },
    slices: manifestSlices,
  };
}

export async function createSlicePackage(design: GeneratedDesign, slices: SliceBox[]): Promise<SlicePackage> {
  const zip = await buildSlicePackage(design, slices);
  const manifest = createManifest(design, slices);
  const blob = await zip.generateAsync({ type: "blob" });

  return {
    blob,
    filename: `${design.id}-figma-package.zip`,
    manifest,
    files: Object.keys(zip.files).sort(),
  };
}

export async function createSliceAssetsPackage(
  design: GeneratedDesign,
  slices: SliceBox[],
): Promise<SliceAssetsPackage> {
  const zip = new JSZip();
  const exportableSlices = getExportableSlices(slices);
  const manifest = createManifest(design, exportableSlices);
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  zip.file("README.md", buildAssetsReadme(exportableSlices.length));

  for (const slice of manifest.slices) {
    const blob = await cropSlice(design.imageUrl, slice, slice.transparent);
    zip.file(slice.assetPath ?? getSliceAssetPath(slice), blob);
  }

  const blob = await zip.generateAsync({ type: "blob" });
  return {
    blob,
    filename: `${design.id}-slice-assets.zip`,
    files: Object.keys(zip.files).sort(),
    sliceCount: exportableSlices.length,
  };
}

export async function buildSlicePackage(design: GeneratedDesign, slices: SliceBox[]) {
  const zip = new JSZip();
  const exportableSlices = getExportableSlices(slices);
  const manifest = createManifest(design, exportableSlices);
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  zip.file("README.md", buildReadme());

  const sourceBlob = await rasterizeImage(design.imageUrl, design.width, design.height);
  zip.file("background/source-image.png", sourceBlob);
  const cleanBackgroundBlob = await createCleanBackground(design.imageUrl, design.width, design.height, exportableSlices);
  zip.file("background/clean-background.png", cleanBackgroundBlob);

  for (const slice of manifest.slices) {
    const blob = await cropSlice(design.imageUrl, slice, slice.transparent);
    zip.file(slice.assetPath ?? getSliceAssetPath(slice), blob);
  }

  return zip;
}

export async function downloadSelectedSlice(design: GeneratedDesign, slice: SliceBox) {
  const blob = await cropSlice(design.imageUrl, slice, slice.transparent);
  downloadBlob(blob, `${getSafeAssetName(slice)}.png`);
}

export async function downloadDesignImage(design: GeneratedDesign) {
  const blob = await rasterizeImage(design.imageUrl, design.width, design.height);
  downloadBlob(blob, `${design.id}-source.png`);
}

export async function renderSlicePreview(design: GeneratedDesign, slice: SliceBox) {
  const blob = await cropSlice(design.imageUrl, slice, slice.transparent);
  return URL.createObjectURL(blob);
}

export async function renderCleanBackgroundPreview(design: GeneratedDesign, slices: SliceBox[]) {
  const blob = await createCleanBackground(design.imageUrl, design.width, design.height, getExportableSlices(slices));
  return URL.createObjectURL(blob);
}

export function downloadManifest(design: GeneratedDesign, slices: SliceBox[]) {
  const blob = new Blob([JSON.stringify(createManifest(design, slices), null, 2)], {
    type: "application/json",
  });
  downloadBlob(blob, `${design.id}-manifest.json`);
}

async function cropSlice(imageUrl: string, slice: SliceBox, transparent: boolean): Promise<Blob> {
  const image = await loadImage(imageUrl);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(slice.width));
  canvas.height = Math.max(1, Math.round(slice.height));

  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Canvas 2D context is unavailable.");
  }

  context.drawImage(
    image,
    Math.round(slice.x),
    Math.round(slice.y),
    Math.round(slice.width),
    Math.round(slice.height),
    0,
    0,
    canvas.width,
    canvas.height,
  );

  if (transparent) {
    removeConnectedEdgeBackground(context, canvas.width, canvas.height);
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Failed to export slice."));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}

async function rasterizeImage(imageUrl: string, width: number, height: number): Promise<Blob> {
  const image = await loadImage(imageUrl);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Canvas 2D context is unavailable.");
  }
  context.drawImage(image, 0, 0, width, height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Failed to export source image."));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}

async function createCleanBackground(
  imageUrl: string,
  width: number,
  height: number,
  slices: SliceBox[],
): Promise<Blob> {
  const image = await loadImage(imageUrl);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Canvas 2D context is unavailable.");
  }

  context.drawImage(image, 0, 0, width, height);

  for (const slice of slices) {
    if (!slice.eraseFromBackground) {
      continue;
    }
    repairRegion(context, width, height, slice);
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Failed to export clean background."));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}

function repairRegion(context: CanvasRenderingContext2D, canvasWidth: number, canvasHeight: number, slice: SliceBox) {
  const padding = Math.max(6, Math.round(Math.min(slice.width, slice.height) * 0.08));
  const x = clampInt(Math.round(slice.x - padding), 0, canvasWidth - 1);
  const y = clampInt(Math.round(slice.y - padding), 0, canvasHeight - 1);
  const width = clampInt(Math.round(slice.width + padding * 2), 1, canvasWidth - x);
  const height = clampInt(Math.round(slice.height + padding * 2), 1, canvasHeight - y);

  const imageData = context.getImageData(x, y, width, height);
  const repaired = new Uint8ClampedArray(imageData.data);
  const left = padding;
  const top = padding;
  const right = Math.max(left + 1, Math.min(width - padding, width - 1));
  const bottom = Math.max(top + 1, Math.min(height - padding, height - 1));

  for (let py = top; py < bottom; py += 1) {
    for (let px = left; px < right; px += 1) {
      const tx = right === left ? 0 : (px - left) / (right - left);
      const ty = bottom === top ? 0 : (py - top) / (bottom - top);
      const topColor = samplePixel(imageData.data, width, px, Math.max(0, top - 1));
      const bottomColor = samplePixel(imageData.data, width, px, Math.min(height - 1, bottom));
      const leftColor = samplePixel(imageData.data, width, Math.max(0, left - 1), py);
      const rightColor = samplePixel(imageData.data, width, Math.min(width - 1, right), py);
      const vertical = mixColor(topColor, bottomColor, ty);
      const horizontal = mixColor(leftColor, rightColor, tx);
      const color = mixColor(vertical, horizontal, 0.5);
      const index = (py * width + px) * 4;
      repaired[index] = color.r;
      repaired[index + 1] = color.g;
      repaired[index + 2] = color.b;
      repaired[index + 3] = 255;
    }
  }

  const smoothed = blurPatch(repaired, width, height, left, top, right, bottom, 2);
  imageData.data.set(smoothed);
  context.putImageData(imageData, x, y);
}

function blurPatch(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  left: number,
  top: number,
  right: number,
  bottom: number,
  passes: number,
) {
  let current = data;
  for (let pass = 0; pass < passes; pass += 1) {
    const next = new Uint8ClampedArray(current);
    for (let y = Math.max(1, top); y < Math.min(height - 1, bottom); y += 1) {
      for (let x = Math.max(1, left); x < Math.min(width - 1, right); x += 1) {
        const index = (y * width + x) * 4;
        for (let channel = 0; channel < 3; channel += 1) {
          next[index + channel] = Math.round(
            (current[index + channel] * 4 +
              current[index - 4 + channel] +
              current[index + 4 + channel] +
              current[index - width * 4 + channel] +
              current[index + width * 4 + channel]) /
              8,
          );
        }
      }
    }
    current = next;
  }
  return current;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Failed to load generated image."));
    image.src = src;
  });
}

function removeConnectedEdgeBackground(context: CanvasRenderingContext2D, width: number, height: number) {
  const imageData = context.getImageData(0, 0, width, height);
  const data = imageData.data;
  const alphaMask = new Uint8Array(width * height);
  const queue: number[] = [];
  const palette = buildEdgeColorPalette(data, width, height);

  const seed = (x: number, y: number) => {
    const index = y * width + x;
    if (alphaMask[index]) {
      return;
    }
    if (!matchesBackgroundPalette(getPixel(data, width, x, y), palette)) {
      return;
    }
    alphaMask[index] = 1;
    queue.push(index);
  };

  for (let x = 0; x < width; x += 1) {
    seed(x, 0);
    seed(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    seed(0, y);
    seed(width - 1, y);
  }

  let queueIndex = 0;
  while (queueIndex < queue.length) {
    const index = queue[queueIndex];
    queueIndex += 1;
    const x = index % width;
    const y = Math.floor(index / width);
    const color = getPixel(data, width, x, y);
    visitNeighbor(x + 1, y, color);
    visitNeighbor(x - 1, y, color);
    visitNeighbor(x, y + 1, color);
    visitNeighbor(x, y - 1, color);
  }

  for (let index = 0; index < alphaMask.length; index += 1) {
    if (!alphaMask[index]) {
      continue;
    }
    data[index * 4 + 3] = 0;
  }

  softenAlphaEdge(data, alphaMask, width, height);
  context.putImageData(imageData, 0, 0);

  function visitNeighbor(x: number, y: number, previousColor: RgbColor) {
    if (x < 0 || y < 0 || x >= width || y >= height) {
      return;
    }
    const index = y * width + x;
    if (alphaMask[index]) {
      return;
    }
    const nextColor = getPixel(data, width, x, y);
    if (!matchesBackgroundPalette(nextColor, palette) || colorDistance(previousColor, nextColor) > 70) {
      return;
    }
    alphaMask[index] = 1;
    queue.push(index);
  }
}

type RgbColor = { r: number; g: number; b: number };

interface ColorCluster extends RgbColor {
  count: number;
}

function buildEdgeColorPalette(data: Uint8ClampedArray, width: number, height: number) {
  const clusters: ColorCluster[] = [];
  const sampleEdge = (x: number, y: number) => addColorCluster(clusters, getPixel(data, width, x, y));

  for (let x = 0; x < width; x += 1) {
    sampleEdge(x, 0);
    sampleEdge(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    sampleEdge(0, y);
    sampleEdge(width - 1, y);
  }

  const minClusterCount = Math.max(2, Math.round((width * 2 + height * 2) * 0.025));
  const palette = clusters
    .filter((cluster) => cluster.count >= minClusterCount)
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return palette.length > 0 ? palette : clusters.sort((a, b) => b.count - a.count).slice(0, 4);
}

function addColorCluster(clusters: ColorCluster[], color: RgbColor) {
  const cluster = clusters.find((candidate) => colorDistance(candidate, color) <= 34);
  if (!cluster) {
    clusters.push({ ...color, count: 1 });
    return;
  }

  const nextCount = cluster.count + 1;
  cluster.r = Math.round((cluster.r * cluster.count + color.r) / nextCount);
  cluster.g = Math.round((cluster.g * cluster.count + color.g) / nextCount);
  cluster.b = Math.round((cluster.b * cluster.count + color.b) / nextCount);
  cluster.count = nextCount;
}

function matchesBackgroundPalette(color: RgbColor, palette: RgbColor[]) {
  return palette.some((sample) => colorDistance(sample, color) <= 58);
}

function softenAlphaEdge(data: Uint8ClampedArray, mask: Uint8Array, width: number, height: number) {
  const edgePixels: number[] = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      if (mask[index]) {
        continue;
      }
      if (mask[index - 1] || mask[index + 1] || mask[index - width] || mask[index + width]) {
        edgePixels.push(index);
      }
    }
  }

  for (const index of edgePixels) {
    data[index * 4 + 3] = Math.min(data[index * 4 + 3], 220);
  }
}

function getPixel(data: Uint8ClampedArray, width: number, x: number, y: number): RgbColor {
  const index = (y * width + x) * 4;
  return {
    r: data[index],
    g: data[index + 1],
    b: data[index + 2],
  };
}

function samplePixel(data: Uint8ClampedArray, width: number, x: number, y: number) {
  return getPixel(data, width, clampInt(x, 0, width - 1), Math.max(0, y));
}

function mixColor(a: RgbColor, b: RgbColor, amount: number) {
  return {
    r: Math.round(a.r + (b.r - a.r) * amount),
    g: Math.round(a.g + (b.g - a.g) * amount),
    b: Math.round(a.b + (b.b - a.b) * amount),
  };
}

function colorDistance(a: RgbColor, b: RgbColor) {
  return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
}

function clampInt(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getSliceAssetPath(slice: SliceBox, usedAssetNames?: Set<string>) {
  const name = usedAssetNames ? getUniqueAssetName(getSafeAssetName(slice), usedAssetNames) : getSafeAssetName(slice);
  return `slices/${name}.png`;
}

function getExportableSlices(slices: SliceBox[]) {
  return slices.filter((slice) => slice.enabled !== false);
}

function getSafeAssetName(slice: SliceBox) {
  const raw = (slice.name || slice.id).trim() || slice.id;
  const safe = raw
    .replace(/[/\\?%*:|"<>]/g, "_")
    .replace(/\s+/g, "-")
    .replace(/_+/g, "_")
    .slice(0, 80);
  return safe || slice.id;
}

function getUniqueAssetName(baseName: string, usedAssetNames: Set<string>) {
  let candidate = baseName;
  let index = 2;
  while (usedAssetNames.has(candidate.toLowerCase())) {
    candidate = `${baseName}-${String(index).padStart(2, "0")}`;
    index += 1;
  }
  usedAssetNames.add(candidate.toLowerCase());
  return candidate;
}

function buildReadme() {
  return `# AI Image Generator Slice Package

This package is generated by the local web prototype.

- manifest.json records original canvas size and slice coordinates.
- slices/*.png contains exported slice images.
- background/source-image.png preserves the original generated image.
- background/clean-background.png removes slices marked for background cleanup.

Next step: the Figma plugin will consume the same manifest, place clean-background.png as the base layer, then place each slice PNG as an independent layer.
`;
}

function buildAssetsReadme(sliceCount: number) {
  return `# AI Image Generator Slice Assets

This package contains ${sliceCount} exported PNG slice assets.

- slices/*.png contains the selected slice images.
- manifest.json records original canvas size, slice names, coordinates, and transparency flags.

Use the Figma package export when you need clean-background.png and direct Figma importer support.
`;
}
