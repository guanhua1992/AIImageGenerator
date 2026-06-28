import { generateMockUIImage } from "./imageGenerator";
import type { GeneratedDesign, GenerationMode, RatioPreset } from "./types";

interface GenerateDesignsInput {
  prompt: string;
  mode: GenerationMode;
  ratio: RatioPreset;
  count: number;
  width?: number;
  height?: number;
  referenceImage?: string;
}

export async function generateDesigns(input: GenerateDesignsInput): Promise<GeneratedDesign[]> {
  try {
    const response = await fetch("/api/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });

    if (!response.ok) {
      throw new Error(`Image2 API failed with ${response.status}`);
    }

    const result = (await response.json()) as { images?: GeneratedDesign[] };
    if (!Array.isArray(result.images) || result.images.length === 0) {
      throw new Error("Image2 API returned no images.");
    }
    return result.images;
  } catch (error) {
    console.warn("Falling back to browser mock Image2 generator.", error);
    const designs: GeneratedDesign[] = [];
    for (let index = 0; index < input.count; index += 1) {
      designs.push(
        await generateMockUIImage({
          prompt: index === 0 ? input.prompt : `${input.prompt} 方案 ${index + 1}`,
          mode: input.mode,
          ratio: input.ratio,
          width: input.width,
          height: input.height,
        }),
      );
    }
    return designs;
  }
}
