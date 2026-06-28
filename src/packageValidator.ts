import type { SliceBox, SliceManifest } from "./types";

const figmaMaxImageSide = 4096;

export type PackageIssueSeverity = "error" | "warning";

export interface PackageValidationIssue {
  severity: PackageIssueSeverity;
  code: string;
  message: string;
  path?: string;
  sliceId?: string;
}

export interface PackageValidationResult {
  ok: boolean;
  issues: PackageValidationIssue[];
  errors: PackageValidationIssue[];
  warnings: PackageValidationIssue[];
  summary: {
    fileCount: number;
    sliceCount: number;
    transparentCount: number;
    cleanupCount: number;
    missingFileCount: number;
  };
}

export function validateSlicePackage(manifest: unknown, files: Iterable<string> = []): PackageValidationResult {
  const fileList = Array.from(files);
  const fileSet = new Set(fileList);
  const issues: PackageValidationIssue[] = [];

  const addIssue = (issue: PackageValidationIssue) => {
    issues.push(issue);
  };

  if (!isRecord(manifest)) {
    addIssue({
      severity: "error",
      code: "invalid-manifest",
      message: "manifest.json 不是有效对象",
    });
    return buildResult(issues, fileList.length, [], 0);
  }

  const assets = isRecord(manifest.assets) ? manifest.assets : {};
  const source = isRecord(manifest.source) ? manifest.source : {};
  const slices = Array.isArray(manifest.slices) ? manifest.slices : [];
  const sourceWidth = getNumber(source.width);
  const sourceHeight = getNumber(source.height);
  const slicesDir = getString(assets.slicesDir) || "slices/";

  if (manifest.version !== 1) {
    addIssue({
      severity: "error",
      code: "unsupported-version",
      message: "manifest 版本不支持",
    });
  }

  if (manifest.exportTarget !== "figma") {
    addIssue({
      severity: "error",
      code: "unsupported-target",
      message: "manifest exportTarget 必须是 figma",
    });
  }

  if (manifest.layerStrategy !== "clean-background-plus-image-slices") {
    addIssue({
      severity: "error",
      code: "unsupported-layer-strategy",
      message: "manifest layerStrategy 不符合 Figma 分层导入要求",
    });
  }

  if (!Number.isFinite(sourceWidth) || sourceWidth <= 0 || !Number.isFinite(sourceHeight) || sourceHeight <= 0) {
    addIssue({
      severity: "error",
      code: "invalid-source-size",
      message: "manifest source 缺少有效的原图尺寸",
    });
  } else if (sourceWidth > figmaMaxImageSide || sourceHeight > figmaMaxImageSide) {
    addIssue({
      severity: "error",
      code: "figma-source-too-large",
      message: `Figma 图片导入单边不能超过 ${figmaMaxImageSide}px`,
    });
  }

  if (!Array.isArray(manifest.slices)) {
    addIssue({
      severity: "error",
      code: "missing-slices",
      message: "manifest 缺少 slices 数组",
    });
  } else if (slices.length === 0) {
    addIssue({
      severity: "error",
      code: "empty-slices",
      message: "至少需要 1 个切片才能导入 Figma",
    });
  }

  if (fileSet.size > 0 && !fileSet.has("manifest.json")) {
    addIssue({
      severity: "error",
      code: "missing-file",
      message: "导出包缺少 manifest.json",
      path: "manifest.json",
    });
  }

  validateRequiredAsset(fileSet, getString(assets.sourceBackground), "原始背景图", addIssue);
  validateRequiredAsset(fileSet, getString(assets.cleanBackground), "干净背景图", addIssue);

  if (!getString(assets.slicesDir)) {
    addIssue({
      severity: "error",
      code: "missing-slices-dir",
      message: "manifest 缺少 slicesDir",
    });
  } else if (!slicesDir.endsWith("/")) {
    addIssue({
      severity: "warning",
      code: "slices-dir-format",
      message: "slicesDir 建议以 / 结尾",
      path: slicesDir,
    });
  }

  const assetPaths = new Set<string>();
  const typedSlices: SliceBox[] = [];

  slices.forEach((sliceValue, index) => {
    if (!isRecord(sliceValue)) {
      addIssue({
        severity: "error",
        code: "invalid-slice",
        message: `第 ${index + 1} 个切片不是有效对象`,
      });
      return;
    }

    const sliceId = getString(sliceValue.id) || `slice_${index + 1}`;
    const name = getString(sliceValue.name) || sliceId;
    const x = getNumber(sliceValue.x);
    const y = getNumber(sliceValue.y);
    const width = getNumber(sliceValue.width);
    const height = getNumber(sliceValue.height);
    const assetPath = getManifestSliceAssetPath(
      {
        id: sliceId,
        name,
        assetPath: getString(sliceValue.assetPath),
      },
      slicesDir,
    );

    const enabled = sliceValue.enabled !== false;
    typedSlices.push({
      id: sliceId,
      name,
      kind: "custom",
      assetPath,
      x,
      y,
      width,
      height,
      enabled,
      transparent: sliceValue.transparent === true,
      eraseFromBackground: sliceValue.eraseFromBackground === true,
      confidence: 1,
    });

    if (!enabled) {
      return;
    }

    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) {
      addIssue({
        severity: "error",
        code: "invalid-slice-geometry",
        message: `${name} 缺少有效坐标或尺寸`,
        path: assetPath,
        sliceId,
      });
      return;
    }

    if (width <= 0 || height <= 0) {
      addIssue({
        severity: "error",
        code: "invalid-slice-size",
        message: `${name} 的宽高必须大于 0`,
        path: assetPath,
        sliceId,
      });
    }

    if (width > figmaMaxImageSide || height > figmaMaxImageSide) {
      addIssue({
        severity: "error",
        code: "figma-slice-too-large",
        message: `${name} 单边超过 ${figmaMaxImageSide}px，无法作为 Figma 图片图层导入`,
        path: assetPath,
        sliceId,
      });
    }

    if (Number.isFinite(sourceWidth) && Number.isFinite(sourceHeight)) {
      const right = x + width;
      const bottom = y + height;
      if (x < 0 || y < 0 || right > sourceWidth + 0.5 || bottom > sourceHeight + 0.5) {
        addIssue({
          severity: "error",
          code: "slice-out-of-bounds",
          message: `${name} 超出原图边界`,
          path: assetPath,
          sliceId,
        });
      }
    }

    if (assetPaths.has(assetPath)) {
      addIssue({
        severity: "error",
        code: "duplicate-slice-asset",
        message: `${name} 的资源路径重复，会导致 zip 内切片覆盖`,
        path: assetPath,
        sliceId,
      });
    }
    assetPaths.add(assetPath);

    if (fileSet.size > 0 && !fileSet.has(assetPath)) {
      addIssue({
        severity: "error",
        code: "missing-file",
        message: `${name} 缺少切片资源文件`,
        path: assetPath,
        sliceId,
      });
    }
  });

  const enabledSliceCount = typedSlices.filter((slice) => slice.enabled !== false).length;
  if (Array.isArray(manifest.slices) && slices.length > 0 && enabledSliceCount === 0) {
    addIssue({
      severity: "error",
      code: "empty-slices",
      message: "至少需要 1 个启用切片才能导入 Figma",
    });
  }

  return buildResult(issues, fileList.length, typedSlices, slices.length);
}

export function getManifestSliceAssetPath(
  slice: Pick<SliceBox, "id" | "name" | "assetPath">,
  slicesDir = "slices/",
) {
  if (slice.assetPath) {
    return slice.assetPath;
  }
  const directory = slicesDir.endsWith("/") ? slicesDir : `${slicesDir}/`;
  return `${directory}${sanitizeAssetName(slice.name || slice.id)}.png`;
}

export function sanitizeAssetName(value: string) {
  const safe = value
    .replace(/[/\\?%*:|"<>]/g, "_")
    .replace(/\s+/g, "-")
    .replace(/_+/g, "_")
    .slice(0, 80);
  return safe || "slice";
}

function validateRequiredAsset(
  fileSet: Set<string>,
  path: string,
  label: string,
  addIssue: (issue: PackageValidationIssue) => void,
) {
  if (!path) {
    addIssue({
      severity: "error",
      code: "missing-asset-path",
      message: `manifest 缺少${label}路径`,
    });
    return;
  }

  if (fileSet.size > 0 && !fileSet.has(path)) {
    addIssue({
      severity: "error",
      code: "missing-file",
      message: `导出包缺少${label}`,
      path,
    });
  }
}

function buildResult(
  issues: PackageValidationIssue[],
  fileCount: number,
  slices: SliceBox[],
  fallbackSliceCount: number,
): PackageValidationResult {
  const errors = issues.filter((issue) => issue.severity === "error");
  const warnings = issues.filter((issue) => issue.severity === "warning");
  const enabledSlices = slices.filter((slice) => slice.enabled !== false);
  return {
    ok: errors.length === 0,
    issues,
    errors,
    warnings,
    summary: {
      fileCount,
      sliceCount: slices.length > 0 ? enabledSlices.length : fallbackSliceCount,
      transparentCount: enabledSlices.filter((slice) => slice.transparent).length,
      cleanupCount: enabledSlices.filter((slice) => slice.eraseFromBackground).length,
      missingFileCount: issues.filter((issue) => issue.code === "missing-file").length,
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getString(value: unknown) {
  return typeof value === "string" ? value : "";
}

function getNumber(value: unknown) {
  return typeof value === "number" ? value : Number.NaN;
}
