export type GenerationMode = "text" | "image";
export type RatioPreset = "1:1" | "4:3" | "3:4" | "9:16" | "16:9" | "custom";
export type SliceKind = "title" | "button" | "icon" | "card" | "chart" | "list" | "tab" | "custom";

export interface GeneratedDesign {
  id: string;
  prompt: string;
  mode: GenerationMode;
  ratio: RatioPreset;
  width: number;
  height: number;
  imageUrl: string;
  provider?: string;
  createdAt: string;
}

export interface SliceBox {
  id: string;
  name: string;
  kind: SliceKind;
  assetPath?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  enabled: boolean;
  transparent: boolean;
  eraseFromBackground: boolean;
  confidence: number;
}

export interface SliceManifest {
  version: 1;
  designId: string;
  exportTarget: "figma";
  layerStrategy: "clean-background-plus-image-slices";
  source: {
    prompt: string;
    mode: GenerationMode;
    ratio: RatioPreset;
    width: number;
    height: number;
    provider?: string;
  };
  assets: {
    sourceBackground: string;
    cleanBackground: string;
    slicesDir: string;
  };
  slices: SliceBox[];
}
