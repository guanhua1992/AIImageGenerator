import type { GeneratedDesign, SliceBox } from "./types";

export type SliceQualitySeverity = "warning" | "info";

export interface SliceQualityIssue {
  id: string;
  severity: SliceQualitySeverity;
  message: string;
  sliceId?: string;
  relatedSliceId?: string;
}

export function inspectSliceQuality(design: GeneratedDesign, slices: SliceBox[]) {
  const issues: SliceQualityIssue[] = [];
  const enabledSlices = slices.filter((slice) => slice.enabled !== false);
  const usedNames = new Map<string, string>();

  for (const slice of enabledSlices) {
    const nameKey = slice.name.trim().toLowerCase();
    if (nameKey) {
      const existingSliceId = usedNames.get(nameKey);
      if (existingSliceId) {
        issues.push({
          id: `duplicate-name-${slice.id}`,
          severity: "warning",
          message: `${slice.name} 命名重复`,
          sliceId: slice.id,
          relatedSliceId: existingSliceId,
        });
      } else {
        usedNames.set(nameKey, slice.id);
      }
    }

    if (slice.width < 32 || slice.height < 32) {
      issues.push({
        id: `small-${slice.id}`,
        severity: "warning",
        message: `${slice.name} 尺寸偏小，可能误切`,
        sliceId: slice.id,
      });
    }

    if (slice.confidence < 0.55) {
      issues.push({
        id: `low-confidence-${slice.id}`,
        severity: "warning",
        message: `${slice.name} 自动识别置信度低`,
        sliceId: slice.id,
      });
    }

    if (!slice.transparent) {
      issues.push({
        id: `opaque-${slice.id}`,
        severity: "info",
        message: `${slice.name} 将以非透明 PNG 导入`,
        sliceId: slice.id,
      });
    }

    if (slice.transparent && !slice.eraseFromBackground) {
      issues.push({
        id: `background-not-erased-${slice.id}`,
        severity: "info",
        message: `${slice.name} 不会从背景清除`,
        sliceId: slice.id,
      });
    }

    const right = slice.x + slice.width;
    const bottom = slice.y + slice.height;
    if (slice.x < 0 || slice.y < 0 || right > design.width || bottom > design.height) {
      issues.push({
        id: `bounds-${slice.id}`,
        severity: "warning",
        message: `${slice.name} 超出原图边界`,
        sliceId: slice.id,
      });
    }
  }

  for (let index = 0; index < enabledSlices.length; index += 1) {
    for (let nextIndex = index + 1; nextIndex < enabledSlices.length; nextIndex += 1) {
      const first = enabledSlices[index];
      const second = enabledSlices[nextIndex];
      const overlapArea = getOverlapArea(first, second);
      if (overlapArea <= 0) {
        continue;
      }

      const smallerArea = Math.max(1, Math.min(first.width * first.height, second.width * second.height));
      if (overlapArea / smallerArea >= 0.12) {
        issues.push({
          id: `overlap-${first.id}-${second.id}`,
          severity: "warning",
          message: `${first.name} 与 ${second.name} 重叠`,
          sliceId: first.id,
          relatedSliceId: second.id,
        });
      }
    }
  }

  return issues;
}

function getOverlapArea(first: SliceBox, second: SliceBox) {
  const left = Math.max(first.x, second.x);
  const top = Math.max(first.y, second.y);
  const right = Math.min(first.x + first.width, second.x + second.width);
  const bottom = Math.min(first.y + first.height, second.y + second.height);
  return Math.max(0, right - left) * Math.max(0, bottom - top);
}
