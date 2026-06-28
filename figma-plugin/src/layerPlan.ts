import { getManifestSliceAssetPath } from "../../src/packageValidator";

export interface ImportManifest {
  version: 1;
  designId: string;
  layerStrategy: string;
  source: {
    prompt: string;
    width: number;
    height: number;
    provider?: string;
  };
  assets: {
    sourceBackground: string;
    cleanBackground: string;
    slicesDir: string;
  };
  slices: SliceLayer[];
}

export interface SliceLayer {
  id: string;
  name: string;
  kind: string;
  assetPath?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  enabled?: boolean;
  transparent: boolean;
  eraseFromBackground: boolean;
}

export interface AssetPayload {
  path: string;
  bytes: ArrayLike<number>;
}

export interface FigmaLayerPlan {
  frame: {
    name: string;
    width: number;
    height: number;
    metadata: Record<string, string>;
  };
  layers: PlannedImageLayer[];
  importedSliceCount: number;
  skippedSliceCount: number;
}

export interface PlannedImageLayer {
  role: "background" | "slice";
  name: string;
  path: string;
  bytes: Uint8Array;
  x: number;
  y: number;
  width: number;
  height: number;
  locked: boolean;
  metadata: Record<string, string>;
}

export function buildFigmaLayerPlan(manifest: ImportManifest, assets: AssetPayload[]): FigmaLayerPlan {
  const assetMap = new Map(assets.map((asset) => [asset.path, Uint8Array.from(asset.bytes)]));
  const width = Math.max(1, Math.round(manifest.source.width));
  const height = Math.max(1, Math.round(manifest.source.height));
  const backgroundPath = assetMap.has(manifest.assets.cleanBackground)
    ? manifest.assets.cleanBackground
    : manifest.assets.sourceBackground;
  const backgroundBytes = assetMap.get(backgroundPath);

  if (!backgroundBytes) {
    throw new Error("Missing clean background image in package.");
  }

  const layers: PlannedImageLayer[] = [
    {
      role: "background",
      name: "background_clean",
      path: backgroundPath,
      bytes: backgroundBytes,
      x: 0,
      y: 0,
      width,
      height,
      locked: true,
      metadata: {
        role: "background",
        designId: manifest.designId,
        assetPath: backgroundPath,
        sourceSize: `${width}x${height}`,
      },
    },
  ];

  let skippedSliceCount = 0;
  for (const slice of manifest.slices) {
    if (slice.enabled === false) {
      skippedSliceCount += 1;
      continue;
    }

    const path = getSliceAssetPath(slice, manifest.assets.slicesDir);
    const bytes = assetMap.get(path);
    if (!bytes) {
      throw new Error(`Missing slice asset: ${path}`);
    }

    layers.push({
      role: "slice",
      name: slice.name || slice.id,
      path,
      bytes,
      x: Math.round(slice.x),
      y: Math.round(slice.y),
      width: Math.max(1, Math.round(slice.width)),
      height: Math.max(1, Math.round(slice.height)),
      locked: false,
      metadata: {
        role: "slice",
        designId: manifest.designId,
        sliceId: slice.id,
        kind: slice.kind,
        assetPath: path,
        transparent: String(slice.transparent),
        eraseFromBackground: String(slice.eraseFromBackground),
        bounds: JSON.stringify({
          x: Math.round(slice.x),
          y: Math.round(slice.y),
          width: Math.max(1, Math.round(slice.width)),
          height: Math.max(1, Math.round(slice.height)),
        }),
      },
    });
  }

  return {
    frame: {
      name: getFrameName(manifest),
      width,
      height,
      metadata: {
        role: "frame",
        designId: manifest.designId,
        layerStrategy: manifest.layerStrategy,
        provider: manifest.source.provider || "",
        prompt: manifest.source.prompt || "",
        sourceSize: `${width}x${height}`,
      },
    },
    layers,
    importedSliceCount: layers.filter((layer) => layer.role === "slice").length,
    skippedSliceCount,
  };
}

export function getSliceAssetPath(slice: Pick<SliceLayer, "id" | "name" | "assetPath">, slicesDir: string) {
  return getManifestSliceAssetPath(slice, slicesDir);
}

function getFrameName(manifest: ImportManifest) {
  const prompt = manifest.source.prompt?.trim();
  if (!prompt) {
    return `Image2 UI ${manifest.designId}`;
  }
  return `Image2 UI - ${prompt.slice(0, 36)}`;
}
