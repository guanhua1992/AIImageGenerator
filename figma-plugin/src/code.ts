import { buildFigmaLayerPlan, type AssetPayload, type ImportManifest } from "./layerPlan";

type PluginMessage =
  | {
      type: "import-package";
      manifest: ImportManifest;
      assets: AssetPayload[];
    }
  | {
      type: "open-workspace";
    }
  | {
      type: "resize";
      width: number;
      height: number;
    };

const webWorkspaceUrl = "http://localhost:5173/";

figma.showUI(__html__, { width: 430, height: 640, themeColors: true });

figma.ui.onmessage = async (message: PluginMessage) => {
  if (message.type === "resize") {
    figma.ui.resize(message.width, message.height);
    return;
  }

  if (message.type === "open-workspace") {
    try {
      figma.openExternal(webWorkspaceUrl);
      figma.ui.postMessage({ type: "workspace-opened" });
    } catch (error) {
      const messageText = error instanceof Error ? error.message : "Failed to open web workspace.";
      figma.ui.postMessage({ type: "workspace-open-error", message: messageText });
    }
    return;
  }

  if (message.type !== "import-package") {
    return;
  }

  try {
    await importPackage(message.manifest, message.assets);
    figma.ui.postMessage({ type: "import-complete" });
  } catch (error) {
    const messageText = error instanceof Error ? error.message : "Import failed.";
    figma.notify(messageText, { error: true });
    figma.ui.postMessage({ type: "import-error", message: messageText });
  }
};

async function importPackage(manifest: ImportManifest, assets: AssetPayload[]) {
  const plan = buildFigmaLayerPlan(manifest, assets);
  const frame = figma.createFrame();

  frame.name = plan.frame.name;
  frame.resize(plan.frame.width, plan.frame.height);
  frame.clipsContent = true;
  frame.fills = [];
  frame.x = Math.round(figma.viewport.center.x - plan.frame.width / 2);
  frame.y = Math.round(figma.viewport.center.y - plan.frame.height / 2);
  applyPluginMetadata(frame, plan.frame.metadata);

  for (const layer of plan.layers) {
    const node = createImageRectangle({
      name: layer.name,
      bytes: layer.bytes,
      x: layer.x,
      y: layer.y,
      width: layer.width,
      height: layer.height,
      metadata: layer.metadata,
    });
    node.locked = layer.locked;
    frame.appendChild(node);
  }

  figma.currentPage.appendChild(frame);
  figma.currentPage.selection = [frame];
  figma.viewport.scrollAndZoomIntoView([frame]);
  figma.notify(`Imported ${plan.importedSliceCount} Image2 layers.`);
}

function createImageRectangle(input: {
  name: string;
  bytes: Uint8Array;
  x: number;
  y: number;
  width: number;
  height: number;
  metadata: Record<string, string>;
}) {
  const image = figma.createImage(input.bytes);
  const node = figma.createRectangle();
  node.name = input.name;
  node.x = Math.round(input.x);
  node.y = Math.round(input.y);
  node.resize(Math.max(1, Math.round(input.width)), Math.max(1, Math.round(input.height)));
  node.fills = [
    {
      type: "IMAGE",
      imageHash: image.hash,
      scaleMode: "FILL",
    },
  ];
  applyPluginMetadata(node, input.metadata);
  return node;
}

function applyPluginMetadata(node: { setPluginData(key: string, value: string): void }, metadata: Record<string, string>) {
  for (const [key, value] of Object.entries(metadata)) {
    node.setPluginData(`image2_${key}`, String(value).slice(0, 1000));
  }
}
