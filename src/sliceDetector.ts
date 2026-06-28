import type { GeneratedDesign, SliceBox, SliceKind } from "./types";

interface RawBox {
  x: number;
  y: number;
  width: number;
  height: number;
  area: number;
}

interface DetectionOptions {
  minSlices?: number;
  maxSlices?: number;
}

export async function detectSlicesFromImage(
  design: GeneratedDesign,
  options: DetectionOptions = {},
): Promise<SliceBox[]> {
  const image = await loadImage(design.imageUrl);
  const scale = Math.min(1, 460 / design.width);
  const width = Math.max(1, Math.round(design.width * scale));
  const height = Math.max(1, Math.round(design.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });

  if (!context) {
    throw new Error("Canvas 2D context is unavailable.");
  }

  context.drawImage(image, 0, 0, width, height);
  const imageData = context.getImageData(0, 0, width, height);
  const mask = createInterestMask(imageData.data, width, height);
  const rawBoxes = findConnectedBoxes(mask, width, height)
    .map((box) => scaleBox(box, 1 / scale))
    .map((box) => expandBox(box, design.width, design.height, Math.round(10 / scale)));

  const merged = mergeNearbyBoxes(rawBoxes, design.width, design.height);
  const filtered = merged
    .filter((box) => isUsefulBox(box, design.width, design.height))
    .sort((a, b) => a.y - b.y || a.x - b.x);

  const maxSlices = options.maxSlices ?? 10;
  const best = chooseRepresentativeBoxes(filtered, maxSlices, design.width, design.height);
  const slices = best.map((box, index) => makeDetectedSlice(box, index, design.width, design.height));

  if (options.minSlices && slices.length < options.minSlices) {
    return [];
  }

  return slices;
}

function createInterestMask(data: Uint8ClampedArray, width: number, height: number) {
  const mask = new Uint8Array(width * height);

  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      const pixelIndex = index * 4;
      const r = data[pixelIndex];
      const g = data[pixelIndex + 1];
      const b = data[pixelIndex + 2];
      const luminance = getLuminance(r, g, b);
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const edge =
        Math.abs(luminance - getLuminanceAt(data, width, x + 1, y)) +
        Math.abs(luminance - getLuminanceAt(data, width, x, y + 1));

      if (luminance < 150 || (chroma > 46 && luminance < 230) || edge > 58) {
        mask[index] = 1;
      }
    }
  }

  return mask;
}

function findConnectedBoxes(mask: Uint8Array, width: number, height: number) {
  const visited = new Uint8Array(mask.length);
  const boxes: RawBox[] = [];
  const queue: number[] = [];

  for (let index = 0; index < mask.length; index += 1) {
    if (!mask[index] || visited[index]) {
      continue;
    }

    visited[index] = 1;
    queue.length = 0;
    queue.push(index);

    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    let area = 0;

    while (queue.length) {
      const current = queue.pop()!;
      const x = current % width;
      const y = Math.floor(current / width);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      area += 1;

      for (let oy = -1; oy <= 1; oy += 1) {
        for (let ox = -1; ox <= 1; ox += 1) {
          if (ox === 0 && oy === 0) {
            continue;
          }
          const nx = x + ox;
          const ny = y + oy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
            continue;
          }
          const next = ny * width + nx;
          if (!mask[next] || visited[next]) {
            continue;
          }
          visited[next] = 1;
          queue.push(next);
        }
      }
    }

    const boxWidth = maxX - minX + 1;
    const boxHeight = maxY - minY + 1;
    if (area >= 10 && boxWidth >= 3 && boxHeight >= 3) {
      boxes.push({ x: minX, y: minY, width: boxWidth, height: boxHeight, area });
    }
  }

  return boxes;
}

function mergeNearbyBoxes(boxes: RawBox[], canvasWidth: number, canvasHeight: number) {
  let current = boxes;
  let changed = true;
  const maxGapX = Math.max(18, canvasWidth * 0.025);
  const maxGapY = Math.max(12, canvasHeight * 0.014);

  while (changed) {
    changed = false;
    const used = new Uint8Array(current.length);
    const next: RawBox[] = [];

    for (let i = 0; i < current.length; i += 1) {
      if (used[i]) {
        continue;
      }

      let box = current[i];
      used[i] = 1;

      for (let j = i + 1; j < current.length; j += 1) {
        if (used[j]) {
          continue;
        }
        if (!shouldMerge(box, current[j], maxGapX, maxGapY)) {
          continue;
        }
        box = unionBox(box, current[j]);
        used[j] = 1;
        changed = true;
      }

      next.push(box);
    }

    current = next;
  }

  return current;
}

function chooseRepresentativeBoxes(boxes: RawBox[], maxSlices: number, canvasWidth: number, canvasHeight: number) {
  const sorted = [...boxes].sort((a, b) => scoreBox(b, canvasWidth, canvasHeight) - scoreBox(a, canvasWidth, canvasHeight));
  const chosen: RawBox[] = [];

  for (const box of sorted) {
    if (chosen.some((existing) => overlapRatio(existing, box) > 0.62)) {
      continue;
    }
    chosen.push(box);
    if (chosen.length >= maxSlices) {
      break;
    }
  }

  return chosen.sort((a, b) => a.y - b.y || a.x - b.x);
}

function makeDetectedSlice(box: RawBox, index: number, canvasWidth: number, canvasHeight: number): SliceBox {
  const kind = classifyBox(box, canvasWidth, canvasHeight);
  const id = `slice_${String(index + 1).padStart(2, "0")}`;

  return {
    id,
    name: `${kind}-${String(index + 1).padStart(2, "0")}`,
    kind,
    x: Math.round(box.x),
    y: Math.round(box.y),
    width: Math.round(box.width),
    height: Math.round(box.height),
    enabled: true,
    transparent: kind === "icon" || kind === "button" || kind === "tab",
    eraseFromBackground: kind === "icon" || kind === "button" || kind === "tab",
    confidence: 0.68,
  };
}

function classifyBox(box: RawBox, canvasWidth: number, canvasHeight: number): SliceKind {
  const aspect = box.width / Math.max(1, box.height);
  const areaRatio = (box.width * box.height) / (canvasWidth * canvasHeight);
  const centerY = box.y + box.height / 2;

  if (centerY > canvasHeight * 0.86) {
    return "tab";
  }
  if (aspect > 3.2 && box.height < canvasHeight * 0.11) {
    return box.y < canvasHeight * 0.24 ? "title" : "button";
  }
  if (aspect > 2.2 && centerY > canvasHeight * 0.45 && centerY < canvasHeight * 0.74) {
    return "chart";
  }
  if (aspect < 1.35 && areaRatio < 0.055) {
    return "icon";
  }
  if (aspect > 2 && box.height < canvasHeight * 0.1) {
    return "list";
  }
  return "card";
}

function isUsefulBox(box: RawBox, canvasWidth: number, canvasHeight: number) {
  const area = box.width * box.height;
  const canvasArea = canvasWidth * canvasHeight;
  if (area < canvasArea * 0.00045) {
    return false;
  }
  if (area > canvasArea * 0.26) {
    return false;
  }
  if (box.width < 16 || box.height < 16) {
    return false;
  }
  return true;
}

function shouldMerge(a: RawBox, b: RawBox, maxGapX: number, maxGapY: number) {
  const gapX = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width));
  const gapY = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height));
  const overlapX = overlap1D(a.x, a.x + a.width, b.x, b.x + b.width);
  const overlapY = overlap1D(a.y, a.y + a.height, b.y, b.y + b.height);
  const minWidth = Math.min(a.width, b.width);
  const minHeight = Math.min(a.height, b.height);

  if (gapX <= maxGapX && overlapY / Math.max(1, minHeight) > 0.24) {
    return true;
  }
  if (gapY <= maxGapY && overlapX / Math.max(1, minWidth) > 0.34) {
    return true;
  }
  return gapX <= maxGapX * 0.7 && gapY <= maxGapY * 0.7;
}

function unionBox(a: RawBox, b: RawBox): RawBox {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.width, b.x + b.width);
  const bottom = Math.max(a.y + a.height, b.y + b.height);
  return {
    x,
    y,
    width: right - x,
    height: bottom - y,
    area: a.area + b.area,
  };
}

function expandBox(box: RawBox, canvasWidth: number, canvasHeight: number, padding: number): RawBox {
  const x = Math.max(0, box.x - padding);
  const y = Math.max(0, box.y - padding);
  const right = Math.min(canvasWidth, box.x + box.width + padding);
  const bottom = Math.min(canvasHeight, box.y + box.height + padding);
  return {
    x,
    y,
    width: right - x,
    height: bottom - y,
    area: box.area,
  };
}

function scaleBox(box: RawBox, scale: number): RawBox {
  return {
    x: box.x * scale,
    y: box.y * scale,
    width: box.width * scale,
    height: box.height * scale,
    area: box.area * scale * scale,
  };
}

function scoreBox(box: RawBox, canvasWidth: number, canvasHeight: number) {
  const area = box.width * box.height;
  const aspect = box.width / Math.max(1, box.height);
  const compactBonus = aspect > 0.45 && aspect < 8 ? 1.15 : 0.8;
  const centerPenalty = box.y + box.height / 2 > canvasHeight * 0.96 ? 0.5 : 1;
  return area * compactBonus * centerPenalty + canvasWidth * canvasHeight * 0.0001;
}

function overlapRatio(a: RawBox, b: RawBox) {
  const overlapX = overlap1D(a.x, a.x + a.width, b.x, b.x + b.width);
  const overlapY = overlap1D(a.y, a.y + a.height, b.y, b.y + b.height);
  const intersection = overlapX * overlapY;
  const minArea = Math.min(a.width * a.height, b.width * b.height);
  return intersection / Math.max(1, minArea);
}

function overlap1D(aStart: number, aEnd: number, bStart: number, bEnd: number) {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

function getLuminance(r: number, g: number, b: number) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function getLuminanceAt(data: Uint8ClampedArray, width: number, x: number, y: number) {
  const index = (y * width + x) * 4;
  return getLuminance(data[index], data[index + 1], data[index + 2]);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Failed to load image for slice detection."));
    image.src = src;
  });
}
