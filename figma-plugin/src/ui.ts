import JSZip from "jszip";
import { buildFigmaLayerPlan, getSliceAssetPath } from "./layerPlan";
import { validateSlicePackage } from "../../src/packageValidator";
import type { SliceManifest } from "../../src/types";

interface PreparedPackage {
  manifest: SliceManifest;
  importedSliceCount: number;
  skippedSliceCount: number;
  layers: PreparedLayerPreview[];
  assets: Array<{
    path: string;
    bytes: number[];
  }>;
}

interface PreparedLayerPreview {
  role: "background" | "slice";
  name: string;
  path: string;
  x: number;
  y: number;
  width: number;
  height: number;
  locked: boolean;
  metadata: Record<string, string>;
}

let preparedPackage: PreparedPackage | null = null;

const input = document.getElementById("packageInput") as HTMLInputElement;
const openWorkspaceButton = document.getElementById("openWorkspaceButton") as HTMLButtonElement;
const importButton = document.getElementById("importButton") as HTMLButtonElement;
const fileName = document.getElementById("fileName") as HTMLSpanElement;
const status = document.getElementById("status") as HTMLDivElement;
const sliceCount = document.getElementById("sliceCount") as HTMLSpanElement;
const transparentCount = document.getElementById("transparentCount") as HTMLSpanElement;
const cleanupCount = document.getElementById("cleanupCount") as HTMLSpanElement;
const packagePreview = document.getElementById("packagePreview") as HTMLElement;
const frameSize = document.getElementById("frameSize") as HTMLSpanElement;
const layerCount = document.getElementById("layerCount") as HTMLSpanElement;
const promptPreview = document.getElementById("promptPreview") as HTMLParagraphElement;
const layerList = document.getElementById("layerList") as HTMLUListElement;

openWorkspaceButton.addEventListener("click", () => {
  setStatus("正在打开 Web 工作台...");
  parent.postMessage(
    {
      pluginMessage: {
        type: "open-workspace",
      },
    },
    "*",
  );
});

input.addEventListener("change", async () => {
  const file = input.files?.[0];
  if (!file) {
    return;
  }

  try {
    setStatus("解析导出包...");
    fileName.textContent = file.name;
    preparedPackage = await preparePackage(file);
    updatePackagePreview(preparedPackage);
    importButton.disabled = false;
    setStatus(`导出包校验通过，将导入 ${preparedPackage.importedSliceCount} 个切片图层`);
  } catch (error) {
    preparedPackage = null;
    importButton.disabled = true;
    clearPackagePreview();
    setStatus(error instanceof Error ? error.message : "导出包解析失败");
  }
});

importButton.addEventListener("click", () => {
  if (!preparedPackage) {
    return;
  }
  importButton.disabled = true;
  setStatus("正在导入 Figma...");
  parent.postMessage(
    {
      pluginMessage: {
        type: "import-package",
        manifest: preparedPackage.manifest,
        assets: preparedPackage.assets,
      },
    },
    "*",
  );
});

window.onmessage = (event: MessageEvent) => {
  const message = event.data.pluginMessage;
  if (message?.type === "import-complete") {
    importButton.disabled = false;
    setStatus("导入完成");
  }
  if (message?.type === "import-error") {
    importButton.disabled = false;
    setStatus(message.message || "导入失败");
  }
  if (message?.type === "workspace-opened") {
    setStatus("已打开 Web 工作台，生成并导出 Figma 包后回到这里导入");
  }
  if (message?.type === "workspace-open-error") {
    setStatus(message.message || "Web 工作台打开失败");
  }
};

async function preparePackage(file: File): Promise<PreparedPackage> {
  const zip = await JSZip.loadAsync(file);
  const manifestFile = zip.file("manifest.json");
  if (!manifestFile) {
    throw new Error("缺少 manifest.json");
  }

  const manifest = JSON.parse(await manifestFile.async("string")) as SliceManifest;
  const files = Object.keys(zip.files).sort();
  const validation = validateSlicePackage(manifest, files);
  if (!validation.ok) {
    throw new Error(validation.errors[0]?.message ?? "导出包校验失败");
  }

  const requiredPaths = [
    manifest.assets.cleanBackground,
    ...manifest.slices
      .filter((slice) => slice.enabled !== false)
      .map((slice) => getSliceAssetPath(slice, manifest.assets.slicesDir)),
  ];

  const assets = [];
  for (const path of requiredPaths) {
    const entry = zip.file(path);
    if (!entry) {
      throw new Error(`缺少资源文件：${path}`);
    }
    const bytes = await entry.async("uint8array");
    assets.push({ path, bytes: Array.from(bytes) });
  }

  const plan = buildFigmaLayerPlan(manifest, assets);
  return {
    manifest,
    importedSliceCount: plan.importedSliceCount,
    skippedSliceCount: plan.skippedSliceCount,
    layers: plan.layers.map(({ bytes: _bytes, ...layer }) => layer),
    assets,
  };
}

function updatePackagePreview(prepared: PreparedPackage) {
  const manifest = prepared.manifest;
  const enabledSlices = manifest.slices.filter((slice) => slice.enabled !== false);
  sliceCount.textContent = String(enabledSlices.length);
  transparentCount.textContent = String(enabledSlices.filter((slice) => slice.transparent).length);
  cleanupCount.textContent = String(enabledSlices.filter((slice) => slice.eraseFromBackground).length);
  frameSize.textContent = `${Math.round(manifest.source.width)} x ${Math.round(manifest.source.height)}`;
  layerCount.textContent = `${prepared.layers.length} 个图层${prepared.skippedSliceCount ? `，跳过 ${prepared.skippedSliceCount} 个隐藏切片` : ""}`;
  promptPreview.textContent = manifest.source.prompt || "未记录 prompt";
  renderLayerList(prepared.layers);
  packagePreview.hidden = false;
}

function clearPackagePreview() {
  sliceCount.textContent = "0";
  transparentCount.textContent = "0";
  cleanupCount.textContent = "0";
  frameSize.textContent = "0 x 0";
  layerCount.textContent = "0 个图层";
  promptPreview.textContent = "";
  layerList.replaceChildren();
  packagePreview.hidden = true;
}

function renderLayerList(layers: PreparedLayerPreview[]) {
  layerList.replaceChildren(
    ...layers.map((layer) => {
      const item = document.createElement("li");
      const chip = document.createElement("span");
      const meta = document.createElement("span");
      const name = document.createElement("strong");
      const path = document.createElement("small");
      const position = document.createElement("span");

      chip.className = layer.role === "background" ? "layer-chip is-background" : "layer-chip";
      chip.textContent = layer.role === "background" ? "BG" : "PNG";

      meta.className = "layer-meta";
      name.textContent = layer.name;
      path.textContent = buildLayerMetaText(layer);
      meta.append(name, path);

      position.className = "layer-position";
      position.textContent = layer.locked ? "locked" : `${Math.round(layer.x)}, ${Math.round(layer.y)}`;

      item.append(chip, meta, position);
      return item;
    }),
  );
}

function buildLayerMetaText(layer: PreparedLayerPreview) {
  const tags = [
    layer.metadata.transparent === "true" ? "透明" : "",
    layer.metadata.eraseFromBackground === "true" ? "清背景" : "",
  ].filter(Boolean);
  return `${Math.round(layer.width)} x ${Math.round(layer.height)}${tags.length ? ` · ${tags.join(" · ")}` : ""} · ${
    layer.path
  }`;
}

function setStatus(value: string) {
  status.textContent = value;
}
