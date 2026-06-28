import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileJson,
  FolderOpen,
  Image as ImageIcon,
  Layers3,
  Loader2,
  Magnet,
  PackageOpen,
  Plus,
  RotateCcw,
  Save,
  Scissors,
  Sparkles,
  Trash2,
  Redo2,
  Undo2,
  Upload,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { createInitialSlices } from "./imageGenerator";
import { generateDesigns } from "./image2Client";
import {
  createManifest,
  createSliceAssetsPackage,
  createSlicePackage,
  downloadDesignImage,
  downloadManifest,
  downloadSelectedSlice,
  renderCleanBackgroundPreview,
  renderSlicePreview,
} from "./exporter";
import { validateSlicePackage, type PackageValidationResult } from "./packageValidator";
import { detectSlicesFromImage } from "./sliceDetector";
import { inspectSliceQuality } from "./sliceQuality";
import type { GeneratedDesign, GenerationMode, RatioPreset, SliceBox, SliceManifest } from "./types";

type Interaction =
  | {
      type: "move";
      id: string;
      startX: number;
      startY: number;
      origin: SliceBox;
    }
  | {
      type: "resize";
      id: string;
      corner: "nw" | "ne" | "sw" | "se";
      startX: number;
      startY: number;
      origin: SliceBox;
    }
  | {
      type: "draw";
      startX: number;
      startY: number;
      currentX: number;
      currentY: number;
    };

const ratioOptions: RatioPreset[] = ["1:1", "4:3", "3:4", "9:16", "16:9", "custom"];
const countOptions = [1, 2, 4];
const projectStorageKey = "ai-image-generator.project.v1";
const customDimensionMin = 256;
const customDimensionMax = 4096;

interface FigmaHandoff {
  filename: string;
  files: string[];
  manifest: SliceManifest;
  validation: PackageValidationResult;
  downloaded: boolean;
}

interface LayerPreview {
  backgroundUrl: string;
  sliceUrls: Record<string, string>;
}

interface SliceHistory {
  past: SliceBox[][];
  future: SliceBox[][];
}

interface SavedProject {
  version: 1;
  savedAt: string;
  generator: {
    mode: GenerationMode;
    prompt: string;
    ratio: RatioPreset;
    customWidth: number;
    customHeight: number;
    count: number;
    referenceName: string;
    referenceImage: string;
  };
  candidates: GeneratedDesign[];
  activeDesign: GeneratedDesign | null;
  slices: SliceBox[];
  selectedSliceId: string;
  previewZoom: number;
  snapEnabled: boolean;
  snapSize: number;
}

export function App() {
  const [mode, setMode] = useState<GenerationMode>("text");
  const [prompt, setPrompt] = useState("帮我生成一个记录宠物粑粑次数的 APP 首页，风格轻柔可爱，卡片式布局");
  const [ratio, setRatio] = useState<RatioPreset>("9:16");
  const [customWidth, setCustomWidth] = useState(900);
  const [customHeight, setCustomHeight] = useState(1600);
  const [count, setCount] = useState(1);
  const [referenceName, setReferenceName] = useState("");
  const [referenceImage, setReferenceImage] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [isDetecting, setIsDetecting] = useState(false);
  const [isDownloadingDesign, setIsDownloadingDesign] = useState(false);
  const [isPreparingFigma, setIsPreparingFigma] = useState(false);
  const [isPreparingAssets, setIsPreparingAssets] = useState(false);
  const [isSliceMode, setIsSliceMode] = useState(false);
  const [isLayerPreview, setIsLayerPreview] = useState(false);
  const [isLayerPreviewLoading, setIsLayerPreviewLoading] = useState(false);
  const [layerPreview, setLayerPreview] = useState<LayerPreview | null>(null);
  const [previewZoom, setPreviewZoom] = useState(1);
  const [snapEnabled, setSnapEnabled] = useState(false);
  const [snapSize, setSnapSize] = useState(8);
  const [figmaHandoff, setFigmaHandoff] = useState<FigmaHandoff | null>(null);
  const [candidates, setCandidates] = useState<GeneratedDesign[]>([]);
  const [activeDesign, setActiveDesign] = useState<GeneratedDesign | null>(null);
  const [slices, setSlices] = useState<SliceBox[]>([]);
  const [sliceHistory, setSliceHistory] = useState<SliceHistory>({ past: [], future: [] });
  const [selectedSliceId, setSelectedSliceId] = useState("");
  const [interaction, setInteraction] = useState<Interaction | null>(null);
  const [slicePreviewUrl, setSlicePreviewUrl] = useState("");
  const [isStorageReady, setIsStorageReady] = useState(false);
  const [hasSavedProject, setHasSavedProject] = useState(false);
  const [projectStatus, setProjectStatus] = useState("本地自动保存");
  const imageRef = useRef<HTMLImageElement | null>(null);
  const projectFileInputRef = useRef<HTMLInputElement | null>(null);
  const slicesRef = useRef<SliceBox[]>([]);
  const activeDesignIdRef = useRef("");
  const activeDesignRef = useRef<GeneratedDesign | null>(null);
  const interactionRef = useRef<Interaction | null>(null);
  const snapRef = useRef({ enabled: false, size: 8 });

  const selectedSlice = useMemo(
    () => slices.find((slice) => slice.id === selectedSliceId) ?? null,
    [selectedSliceId, slices],
  );
  const exportableSlices = useMemo(() => slices.filter(isSliceEnabled), [slices]);
  const draftSlice = useMemo(() => {
    if (!activeDesign || interaction?.type !== "draw") {
      return null;
    }
    return sliceFromPoints(
      interaction.startX,
      interaction.startY,
      interaction.currentX,
      interaction.currentY,
      activeDesign,
    );
  }, [activeDesign, interaction]);
  const sliceStats = useMemo(
    () => ({
      total: slices.length,
      exportable: exportableSlices.length,
      transparent: exportableSlices.filter((slice) => slice.transparent).length,
      cleanBackground: exportableSlices.filter((slice) => slice.eraseFromBackground).length,
    }),
    [exportableSlices, slices.length],
  );
  const qualityIssues = useMemo(() => (activeDesign ? inspectSliceQuality(activeDesign, slices) : []), [activeDesign, slices]);
  const qualityWarnings = useMemo(
    () => qualityIssues.filter((issue) => issue.severity === "warning"),
    [qualityIssues],
  );
  const qualityStatusText =
    qualityWarnings.length > 0
      ? `${qualityWarnings.length} 项需检查`
      : qualityIssues.length > 0
        ? `${qualityIssues.length} 项提示`
        : "可导出";

  useEffect(() => {
    const savedProject = readStoredProject();
    if (savedProject) {
      restoreProject(savedProject, "已恢复本地项目");
      setHasSavedProject(true);
    }
    setIsStorageReady(true);
  }, []);

  useEffect(() => {
    if (!isStorageReady) {
      return;
    }
    if (!activeDesign && candidates.length === 0 && slices.length === 0) {
      return;
    }

    const project = buildCurrentProject();
    try {
      window.localStorage.setItem(projectStorageKey, JSON.stringify(project));
      setHasSavedProject(true);
    } catch {
      setProjectStatus("本地保存失败，可导出项目 JSON");
    }
  }, [
    activeDesign,
    candidates,
    count,
    customHeight,
    customWidth,
    isStorageReady,
    mode,
    previewZoom,
    prompt,
    ratio,
    referenceImage,
    referenceName,
    selectedSliceId,
    snapEnabled,
    snapSize,
    slices,
  ]);

  useEffect(() => {
    activeDesignRef.current = activeDesign;
  }, [activeDesign]);

  useEffect(() => {
    slicesRef.current = slices;
  }, [slices]);

  useEffect(() => {
    interactionRef.current = interaction;
  }, [interaction]);

  useEffect(() => {
    snapRef.current = { enabled: snapEnabled, size: snapSize };
  }, [snapEnabled, snapSize]);

  useEffect(() => {
    const handleMove = (event: PointerEvent) => {
      const currentInteraction = interactionRef.current;
      const design = activeDesignRef.current;
      const rawPoint = toImagePointFromRefs(imageRef.current, design, event.clientX, event.clientY);
      if (!currentInteraction || !design || !rawPoint) {
        return;
      }
      const point = snapPoint(rawPoint, snapRef.current);
      if (!point) {
        return;
      }

      if (currentInteraction.type === "draw") {
        const nextInteraction = {
          ...currentInteraction,
          currentX: point.x,
          currentY: point.y,
        };
        interactionRef.current = nextInteraction;
        setInteraction(nextInteraction);
        return;
      }

      const dx = point.x - currentInteraction.startX;
      const dy = point.y - currentInteraction.startY;

      setSlices((current) => {
        const nextSlices = current.map((slice) => {
          if (slice.id !== currentInteraction.id) {
            return slice;
          }

          if (currentInteraction.type === "move") {
            return clampAndSnapSlice(
              {
                ...slice,
                x: currentInteraction.origin.x + dx,
                y: currentInteraction.origin.y + dy,
              },
              design,
              snapRef.current,
            );
          }

          return clampAndSnapSlice(
            resizeSlice(currentInteraction.origin, currentInteraction.corner, dx, dy),
            design,
            snapRef.current,
          );
        });
        slicesRef.current = nextSlices;
        return nextSlices;
      });
    };

    const handleUp = () => {
      const currentInteraction = interactionRef.current;
      const design = activeDesignRef.current;
      if (currentInteraction?.type === "draw" && design) {
        const drawnSlice = sliceFromPoints(
          currentInteraction.startX,
          currentInteraction.startY,
          currentInteraction.currentX,
          currentInteraction.currentY,
          design,
        );
        if (drawnSlice.width >= 18 && drawnSlice.height >= 18) {
          const id = getNextSliceId(slicesRef.current);
          const nextSlice: SliceBox = {
            id,
            name: id,
            kind: "custom",
            x: Math.round(drawnSlice.x),
            y: Math.round(drawnSlice.y),
            width: Math.round(drawnSlice.width),
            height: Math.round(drawnSlice.height),
            enabled: true,
            transparent: true,
            eraseFromBackground: true,
            confidence: 1,
          };
          commitSlices((current) => [...current, nextSlice], { selectedId: id });
        }
      }
      interactionRef.current = null;
      setInteraction(null);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
  }, []);

  useEffect(() => {
    let objectUrl = "";
    let cancelled = false;

    if (!activeDesign || !selectedSlice) {
      setSlicePreviewUrl("");
      return;
    }

    const render = async () => {
      try {
        objectUrl = await renderSlicePreview(activeDesign, selectedSlice);
        if (!cancelled) {
          setSlicePreviewUrl(objectUrl);
        }
      } catch {
        if (!cancelled) {
          setSlicePreviewUrl("");
        }
      }
    };

    void render();

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [activeDesign, selectedSlice]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) {
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) {
          redoSlices();
        } else {
          undoSlices();
        }
        return;
      }

      if (!activeDesign || !selectedSliceId) {
        return;
      }

      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        removeSlice(selectedSliceId);
        return;
      }

      const adjustment = getKeyboardAdjustment(event);
      if (!adjustment) {
        return;
      }

      event.preventDefault();
      commitSlices((current) =>
        current.map((slice) =>
          slice.id === selectedSliceId
            ? clampSlice(
                {
                  ...slice,
                  x: slice.x + adjustment.dx,
                  y: slice.y + adjustment.dy,
                  width: slice.width + adjustment.dw,
                  height: slice.height + adjustment.dh,
                },
                activeDesign,
              )
            : slice,
        ),
      );
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeDesign, selectedSliceId, sliceHistory]);

  useEffect(() => {
    let cancelled = false;
    let objectUrls: string[] = [];

    if (!isLayerPreview || !activeDesign || exportableSlices.length === 0) {
      setLayerPreview(null);
      setIsLayerPreviewLoading(false);
      return;
    }

    const render = async () => {
      setIsLayerPreviewLoading(true);
      const nextObjectUrls: string[] = [];
      try {
        const backgroundUrl = await renderCleanBackgroundPreview(activeDesign, exportableSlices);
        nextObjectUrls.push(backgroundUrl);

        const entries = await Promise.all(
          exportableSlices.map(async (slice) => {
            const url = await renderSlicePreview(activeDesign, slice);
            nextObjectUrls.push(url);
            return [slice.id, url] as const;
          }),
        );

        if (cancelled) {
          nextObjectUrls.forEach((url) => URL.revokeObjectURL(url));
          return;
        }

        objectUrls = nextObjectUrls;
        setLayerPreview({
          backgroundUrl,
          sliceUrls: Object.fromEntries(entries),
        });
      } catch {
        nextObjectUrls.forEach((url) => URL.revokeObjectURL(url));
        if (!cancelled) {
          setLayerPreview(null);
        }
      } finally {
        if (!cancelled) {
          setIsLayerPreviewLoading(false);
        }
      }
    };

    void render();

    return () => {
      cancelled = true;
      for (const url of objectUrls) {
        URL.revokeObjectURL(url);
      }
    };
  }, [activeDesign, exportableSlices, isLayerPreview]);

  const runGeneration = async () => {
    setIsGenerating(true);
    try {
      const generated = await generateDesigns({
        prompt,
        mode,
        ratio,
        count,
        width: ratio === "custom" ? customWidth : undefined,
        height: ratio === "custom" ? customHeight : undefined,
        referenceImage: mode === "image" ? referenceImage : undefined,
      });
      setCandidates(generated);
      selectDesign(generated[0]);
    } finally {
      setIsGenerating(false);
    }
  };

  const selectDesign = (design: GeneratedDesign) => {
    const nextSlices = createInitialSlices(design);
    activeDesignIdRef.current = design.id;
    setActiveDesign(design);
    slicesRef.current = nextSlices;
    setSlices(nextSlices);
    setSelectedSliceId(nextSlices[0]?.id ?? "");
    resetSliceHistory();
    void runAutoDetection(design, nextSlices, { silent: true });
  };

  const updateSelectedSlice = (patch: Partial<SliceBox>) => {
    if (!selectedSliceId) {
      return;
    }
    commitSlices((current) =>
      current.map((slice) =>
        slice.id === selectedSliceId && activeDesign ? clampSlice({ ...slice, ...patch }, activeDesign) : slice,
      ),
    );
  };

  const setZoom = (nextZoom: number) => {
    setPreviewZoom(Math.max(0.5, Math.min(2, nextZoom)));
  };

  const commitSlices = (
    nextSlicesOrUpdater: SliceBox[] | ((current: SliceBox[]) => SliceBox[]),
    options: { record?: boolean; selectedId?: string } = {},
  ) => {
    const previous = slicesRef.current;
    const nextSlices =
      typeof nextSlicesOrUpdater === "function" ? nextSlicesOrUpdater(previous) : nextSlicesOrUpdater;

    if (options.record !== false && !areSliceListsEqual(previous, nextSlices)) {
      setSliceHistory((current) => ({
        past: [...current.past.slice(-39), cloneSlices(previous)],
        future: [],
      }));
    }

    slicesRef.current = nextSlices;
    setSlices(nextSlices);
    if (options.selectedId !== undefined) {
      setSelectedSliceId(options.selectedId);
    }
  };

  const recordSliceSnapshot = () => {
    setSliceHistory((current) => ({
      past: [...current.past.slice(-39), cloneSlices(slicesRef.current)],
      future: [],
    }));
  };

  const resetSliceHistory = () => {
    setSliceHistory({ past: [], future: [] });
  };

  const undoSlices = () => {
    if (sliceHistory.past.length === 0) {
      return;
    }

    const previous = cloneSlices(sliceHistory.past[sliceHistory.past.length - 1]);
    const current = cloneSlices(slicesRef.current);
    slicesRef.current = previous;
    setSlices(previous);
    setSelectedSliceId((currentSelected) => getValidSelectedSliceId(previous, currentSelected));
    setSliceHistory({
      past: sliceHistory.past.slice(0, -1),
      future: [current, ...sliceHistory.future].slice(0, 40),
    });
  };

  const redoSlices = () => {
    if (sliceHistory.future.length === 0) {
      return;
    }

    const next = cloneSlices(sliceHistory.future[0]);
    const current = cloneSlices(slicesRef.current);
    slicesRef.current = next;
    setSlices(next);
    setSelectedSliceId((currentSelected) => getValidSelectedSliceId(next, currentSelected));
    setSliceHistory({
      past: [...sliceHistory.past.slice(-39), current],
      future: sliceHistory.future.slice(1),
    });
  };

  const buildCurrentProject = (): SavedProject => ({
    version: 1,
    savedAt: new Date().toISOString(),
    generator: {
      mode,
      prompt,
      ratio,
      customWidth,
      customHeight,
      count,
      referenceName,
      referenceImage,
    },
    candidates,
    activeDesign,
    slices,
    selectedSliceId,
    previewZoom,
    snapEnabled,
    snapSize,
  });

  const restoreProject = (project: SavedProject, status: string) => {
    const normalizedSlices = project.slices.map(normalizeSlice);
    const selectedStillExists = normalizedSlices.some((slice) => slice.id === project.selectedSliceId);

    setMode(project.generator.mode);
    setPrompt(project.generator.prompt);
    setRatio(project.generator.ratio);
    setCustomWidth(project.generator.customWidth);
    setCustomHeight(project.generator.customHeight);
    setCount(project.generator.count);
    setReferenceName(project.generator.referenceName);
    setReferenceImage(project.generator.referenceImage);
    setCandidates(project.candidates);
    setActiveDesign(project.activeDesign);
    slicesRef.current = normalizedSlices;
    setSlices(normalizedSlices);
    setSelectedSliceId(selectedStillExists ? project.selectedSliceId : normalizedSlices[0]?.id ?? "");
    setPreviewZoom(project.previewZoom);
    setSnapEnabled(project.snapEnabled);
    setSnapSize(project.snapSize);
    setIsLayerPreview(false);
    setLayerPreview(null);
    activeDesignIdRef.current = project.activeDesign?.id ?? "";
    resetSliceHistory();
    setProjectStatus(status);
  };

  const restoreSavedProject = () => {
    const project = readStoredProject();
    if (!project) {
      setProjectStatus("没有找到本地项目");
      return;
    }
    restoreProject(project, "已恢复本地项目");
  };

  const exportProjectJson = () => {
    const project = buildCurrentProject();
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: "application/json" });
    downloadPackage(blob, `${project.activeDesign?.id ?? "image2-ui"}-project.json`);
    setProjectStatus("项目 JSON 已导出");
  };

  const importProjectJson = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    try {
      const project = normalizeSavedProject(JSON.parse(await readFileAsText(file)));
      if (!project) {
        throw new Error("Invalid project file");
      }
      restoreProject(project, "已导入项目 JSON");
      setHasSavedProject(true);
    } catch {
      setProjectStatus("项目 JSON 解析失败");
    } finally {
      if (projectFileInputRef.current) {
        projectFileInputRef.current.value = "";
      }
    }
  };

  const addSlice = () => {
    if (!activeDesign) {
      return;
    }
    const id = `slice_${String(slices.length + 1).padStart(2, "0")}`;
    const nextSlice: SliceBox = {
      id,
      name: "custom-layer",
      kind: "custom",
      x: Math.round(activeDesign.width * 0.32),
      y: Math.round(activeDesign.height * 0.32),
      width: Math.round(activeDesign.width * 0.28),
      height: Math.round(activeDesign.height * 0.12),
      enabled: true,
      transparent: false,
      eraseFromBackground: false,
      confidence: 1,
    };
    commitSlices((current) => [...current, nextSlice], { selectedId: id });
  };

  const setAllSlicesTransparent = () => {
    commitSlices((current) =>
      current.map((slice) => ({
        ...slice,
        transparent: true,
        eraseFromBackground: true,
      })),
    );
  };

  const toggleSliceEnabled = (sliceId: string) => {
    commitSlices((current) =>
      current.map((slice) => (slice.id === sliceId ? { ...slice, enabled: !isSliceEnabled(slice) } : slice)),
    );
  };

  const handleReferenceFile = async (file: File | undefined) => {
    if (!file) {
      setReferenceName("");
      setReferenceImage("");
      return;
    }
    setReferenceName(file.name);
    setReferenceImage(await readFileAsDataUrl(file));
  };

  const removeSelectedSlice = () => {
    if (!selectedSliceId) {
      return;
    }
    removeSlice(selectedSliceId);
  };

  const removeSlice = (sliceId: string) => {
    commitSlices((current) => {
      const remaining = current.filter((slice) => slice.id !== sliceId);
      return remaining;
    }, { selectedId: selectedSliceId === sliceId ? getValidSelectedSliceId(slicesRef.current.filter((slice) => slice.id !== sliceId), "") : selectedSliceId });
  };

  const resetAutoSlices = () => {
    if (!activeDesign) {
      return;
    }
    void runAutoDetection(activeDesign, createInitialSlices(activeDesign));
  };

  const prepareFigmaImport = async () => {
    if (!activeDesign || exportableSlices.length === 0) {
      return;
    }

    setIsPreparingFigma(true);
    try {
      const slicePackage = await createSlicePackage(activeDesign, exportableSlices);
      const validation = validateSlicePackage(slicePackage.manifest, slicePackage.files);
      if (validation.ok) {
        downloadPackage(slicePackage.blob, slicePackage.filename);
      }
      setFigmaHandoff({
        filename: slicePackage.filename,
        files: slicePackage.files,
        manifest: slicePackage.manifest,
        validation,
        downloaded: validation.ok,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Figma 包生成失败";
      setFigmaHandoff({
        filename: `${activeDesign.id}-figma-package.zip`,
        files: [],
        manifest: createManifest(activeDesign, exportableSlices),
        validation: createPackageBuildError(message),
        downloaded: false,
      });
      setProjectStatus("Figma 包生成失败，请检查图片是否可导出");
    } finally {
      setIsPreparingFigma(false);
    }
  };

  const downloadAllSlices = async () => {
    if (!activeDesign || exportableSlices.length === 0) {
      return;
    }

    setIsPreparingAssets(true);
    try {
      const assetsPackage = await createSliceAssetsPackage(activeDesign, exportableSlices);
      downloadPackage(assetsPackage.blob, assetsPackage.filename);
      setProjectStatus(`已下载 ${assetsPackage.sliceCount} 个切图资产`);
    } catch {
      setProjectStatus("切图资产包生成失败，请检查图片是否可导出");
    } finally {
      setIsPreparingAssets(false);
    }
  };

  const downloadActiveDesign = async () => {
    if (!activeDesign) {
      return;
    }

    setIsDownloadingDesign(true);
    try {
      await downloadDesignImage(activeDesign);
      setProjectStatus("生成稿已下载");
    } catch {
      setProjectStatus("生成稿下载失败，请检查图片是否可导出");
    } finally {
      setIsDownloadingDesign(false);
    }
  };

  const runAutoDetection = async (
    design: GeneratedDesign,
    fallbackSlices: SliceBox[],
    options: { silent?: boolean } = {},
  ) => {
    if (!options.silent) {
      setIsDetecting(true);
    }
    try {
      const detected = await detectSlicesFromImage(design, { minSlices: 3, maxSlices: 10 });
      const nextSlices = detected.length >= 3 ? detected : fallbackSlices;
      if (activeDesignIdRef.current !== design.id) {
        return;
      }
      commitSlices(nextSlices, { record: !options.silent, selectedId: nextSlices[0]?.id ?? "" });
      setSelectedSliceId(nextSlices[0]?.id ?? "");
    } catch {
      if (activeDesignIdRef.current !== design.id) {
        return;
      }
      commitSlices(fallbackSlices, { record: !options.silent, selectedId: fallbackSlices[0]?.id ?? "" });
      setSelectedSliceId(fallbackSlices[0]?.id ?? "");
    } finally {
      if (!options.silent) {
        setIsDetecting(false);
      }
    }
  };

  const beginMove = (event: React.PointerEvent, slice: SliceBox) => {
    event.preventDefault();
    event.stopPropagation();
    const point = snapPoint(toImagePoint(event.clientX, event.clientY), snapRef.current);
    if (!point) {
      return;
    }
    const nextInteraction: Interaction = {
      type: "move",
      id: slice.id,
      startX: point.x,
      startY: point.y,
      origin: slice,
    };
    setSelectedSliceId(slice.id);
    recordSliceSnapshot();
    interactionRef.current = nextInteraction;
    setInteraction(nextInteraction);
  };

  const beginDraw = (event: React.PointerEvent) => {
    if (!activeDesign || !isSliceMode) {
      return;
    }
    event.preventDefault();
    const point = snapPoint(toImagePoint(event.clientX, event.clientY), snapRef.current);
    if (!point) {
      return;
    }
    const nextInteraction: Interaction = {
      type: "draw",
      startX: point.x,
      startY: point.y,
      currentX: point.x,
      currentY: point.y,
    };
    setSelectedSliceId("");
    interactionRef.current = nextInteraction;
    setInteraction(nextInteraction);
  };

  const beginResize = (event: React.PointerEvent, slice: SliceBox, corner: InteractionCorner) => {
    event.preventDefault();
    event.stopPropagation();
    const point = snapPoint(toImagePoint(event.clientX, event.clientY), snapRef.current);
    if (!point) {
      return;
    }
    const nextInteraction: Interaction = {
      type: "resize",
      id: slice.id,
      corner,
      startX: point.x,
      startY: point.y,
      origin: slice,
    };
    setSelectedSliceId(slice.id);
    recordSliceSnapshot();
    interactionRef.current = nextInteraction;
    setInteraction(nextInteraction);
  };

  const toImagePoint = (clientX: number, clientY: number) => {
    return toImagePointFromRefs(imageRef.current, activeDesign, clientX, clientY);
  };

  const canExport = Boolean(activeDesign && exportableSlices.length);

  return (
    <main className="app-shell">
      <aside className="left-panel">
        <div className="brand-row">
          <span className="brand-dot" />
          <div>
            <h1>AI Image Generator</h1>
            <p>Image2 UI slicing workspace</p>
          </div>
        </div>

        <div className="tab-switch" aria-label="generation mode">
          <button className={mode === "text" ? "is-active" : ""} onClick={() => setMode("text")}>
            文生图
          </button>
          <button className={mode === "image" ? "is-active" : ""} onClick={() => setMode("image")}>
            图生图
          </button>
        </div>

        <section className="control-group">
          <label htmlFor="prompt">1. 输入描述词</label>
          <textarea
            id="prompt"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            maxLength={1000}
          />
          <span className="counter">{prompt.length} / 1000</span>
        </section>

        {mode === "image" && (
          <section className="control-group">
            <label>参考图</label>
            <label className="upload-target">
              <Upload size={17} />
              <input
                type="file"
                accept="image/*"
                onChange={(event) => void handleReferenceFile(event.target.files?.[0])}
              />
              <span>{referenceName || "选择参考图"}</span>
            </label>
          </section>
        )}

        <section className="control-group">
          <label>2. 图片比例</label>
          <div className="ratio-grid">
            {ratioOptions.map((item) => (
              <button
                key={item}
                className={ratio === item ? "is-active" : ""}
                onClick={() => setRatio(item)}
              >
                {getRatioLabel(item)}
              </button>
            ))}
          </div>
          {ratio === "custom" && (
            <div className="custom-size-grid">
              <label>
                W
                <input
                  type="number"
                  min={customDimensionMin}
                  max={customDimensionMax}
                  value={customWidth}
                  onChange={(event) => setCustomWidth(clampCustomDimension(Number(event.target.value), customWidth))}
                />
              </label>
              <label>
                H
                <input
                  type="number"
                  min={customDimensionMin}
                  max={customDimensionMax}
                  value={customHeight}
                  onChange={(event) => setCustomHeight(clampCustomDimension(Number(event.target.value), customHeight))}
                />
              </label>
            </div>
          )}
        </section>

        <section className="control-group">
          <label>3. 图片数量</label>
          <div className="count-row">
            {countOptions.map((item) => (
              <button
                key={item}
                className={count === item ? "is-active" : ""}
                onClick={() => setCount(item)}
              >
                {item}
              </button>
            ))}
          </div>
        </section>

        <button className="primary-action" onClick={runGeneration} disabled={isGenerating}>
          {isGenerating ? <Loader2 className="spin" size={18} /> : <Sparkles size={18} />}
          {isGenerating ? "生成中..." : "生成设计图"}
        </button>

        <section className="slice-tools">
          <div className="tool-title">
            <Layers3 size={17} />
            <span>切图工具</span>
          </div>
          <div className="tool-grid">
            <button onClick={resetAutoSlices} disabled={!activeDesign || isDetecting}>
              {isDetecting ? <Loader2 className="spin" size={16} /> : <Wand2 size={16} />}
              {isDetecting ? "识别中" : "自动识别"}
            </button>
            <button onClick={undoSlices} disabled={sliceHistory.past.length === 0}>
              <Undo2 size={16} />
              撤销
            </button>
            <button onClick={redoSlices} disabled={sliceHistory.future.length === 0}>
              <Redo2 size={16} />
              重做
            </button>
            <button onClick={addSlice} disabled={!activeDesign}>
              <Plus size={16} />
              新增切片
            </button>
            <button onClick={removeSelectedSlice} disabled={!selectedSlice}>
              <Trash2 size={16} />
              删除
            </button>
            <button
              onClick={() => activeDesign && selectedSlice && downloadSelectedSlice(activeDesign, selectedSlice)}
              disabled={!selectedSlice || !activeDesign}
            >
              <Scissors size={16} />
              下载切片
            </button>
          </div>
        </section>

        <section className="project-tools">
          <div className="tool-title">
            <Save size={17} />
            <span>项目</span>
          </div>
          <div className="tool-grid">
            <button onClick={restoreSavedProject} disabled={!hasSavedProject}>
              <RotateCcw size={16} />
              恢复
            </button>
            <button onClick={exportProjectJson}>
              <Download size={16} />
              导出项目
            </button>
            <button onClick={() => projectFileInputRef.current?.click()}>
              <FolderOpen size={16} />
              导入项目
            </button>
          </div>
          <input
            ref={projectFileInputRef}
            type="file"
            accept="application/json"
            className="project-file-input"
            onChange={(event) => void importProjectJson(event.target.files?.[0])}
          />
          <span className="project-status">{projectStatus}</span>
        </section>
      </aside>

      <section className="workspace">
        <header className="workspace-header">
          <div>
            <strong>生成结果</strong>
            <span>{activeDesign ? `${activeDesign.width} x ${activeDesign.height}` : "等待生成"}</span>
            {activeDesign?.provider && <span>provider: {activeDesign.provider}</span>}
          </div>
          <div className="header-actions">
            <button
              className={isSliceMode ? "is-active" : ""}
              onClick={() => setIsSliceMode((current) => !current)}
              disabled={!activeDesign}
            >
              <Scissors size={16} />
              切图
            </button>
            <button
              className={isLayerPreview ? "is-active" : ""}
              onClick={() => setIsLayerPreview((current) => !current)}
              disabled={!canExport}
            >
              {isLayerPreviewLoading ? <Loader2 className="spin" size={16} /> : <Eye size={16} />}
              分层预览
            </button>
            <div className="zoom-controls" aria-label="canvas zoom controls">
              <button
                title="缩小画布"
                onClick={() => setZoom(previewZoom - 0.25)}
                disabled={!activeDesign || previewZoom <= 0.5}
              >
                <ZoomOut size={15} />
              </button>
              <span>{Math.round(previewZoom * 100)}%</span>
              <button
                title="放大画布"
                onClick={() => setZoom(previewZoom + 0.25)}
                disabled={!activeDesign || previewZoom >= 2}
              >
                <ZoomIn size={15} />
              </button>
              <button title="重置缩放" onClick={() => setZoom(1)} disabled={!activeDesign || previewZoom === 1}>
                <RotateCcw size={15} />
              </button>
            </div>
            <div className={snapEnabled ? "snap-controls is-active" : "snap-controls"} aria-label="snap controls">
              <button
                title="网格吸附"
                onClick={() => setSnapEnabled((current) => !current)}
                disabled={!activeDesign}
              >
                <Magnet size={15} />
              </button>
              {[4, 8, 16].map((size) => (
                <button
                  key={size}
                  className={snapSize === size ? "is-active" : ""}
                  onClick={() => {
                    setSnapEnabled(true);
                    setSnapSize(size);
                  }}
                  disabled={!activeDesign}
                >
                  {size}
                </button>
              ))}
            </div>
            <button onClick={() => activeDesign && downloadManifest(activeDesign, exportableSlices)} disabled={!canExport}>
              <FileJson size={16} />
              Manifest
            </button>
            <button onClick={prepareFigmaImport} disabled={!canExport || isPreparingFigma}>
              {isPreparingFigma ? <Loader2 className="spin" size={16} /> : <Download size={16} />}
              {isPreparingFigma ? "准备中" : "导出 Figma 包"}
            </button>
            <button onClick={downloadAllSlices} disabled={!canExport || isPreparingAssets}>
              {isPreparingAssets ? <Loader2 className="spin" size={16} /> : <Download size={16} />}
              {isPreparingAssets ? "打包中" : "全部下载"}
            </button>
            <button className="dark-action" onClick={prepareFigmaImport} disabled={!canExport || isPreparingFigma}>
              {isPreparingFigma ? <Loader2 className="spin" size={16} /> : <PackageOpen size={16} />}
              {isPreparingFigma ? "准备中" : "导入 Figma"}
            </button>
          </div>
        </header>

        <div className="workspace-body">
          <div className="preview-column">
            <div className="candidate-strip">
              {candidates.length === 0 ? (
                <span className="empty-strip">生成后会显示候选图</span>
              ) : (
                candidates.map((candidate, index) => (
                  <button
                    key={candidate.id}
                    className={activeDesign?.id === candidate.id ? "candidate is-active" : "candidate"}
                    onClick={() => selectDesign(candidate)}
                    aria-label={`select generated design ${index + 1}`}
                  >
                    <img src={candidate.imageUrl} alt="" />
                    <span>{index + 1}</span>
                  </button>
                ))
              )}
            </div>

            <div className="canvas-stage">
              {activeDesign ? (
                <div
                  className="image-layer"
                  style={{
                    aspectRatio: `${activeDesign.width} / ${activeDesign.height}`,
                    width: `min(${Math.round(520 * previewZoom)}px, ${Math.round(72 * previewZoom)}vh)`,
                  }}
                >
                  {isLayerPreview && layerPreview?.backgroundUrl ? (
                    <>
                      <img
                        ref={imageRef}
                        src={layerPreview.backgroundUrl}
                        alt="clean background preview"
                        draggable={false}
                      />
                      <div className="figma-layer-preview" aria-hidden="true">
                        {exportableSlices.map((slice) => {
                          const sliceUrl = layerPreview.sliceUrls[slice.id];
                          if (!sliceUrl) {
                            return null;
                          }
                          return (
                            <img
                              key={slice.id}
                              src={sliceUrl}
                              alt=""
                              style={toSliceStyle(slice, activeDesign)}
                              draggable={false}
                            />
                          );
                        })}
                      </div>
                    </>
                  ) : (
                    <img ref={imageRef} src={activeDesign.imageUrl} alt="generated UI design" draggable={false} />
                  )}
                  <button
                    className="source-download-button"
                    title="下载当前生成稿"
                    onClick={downloadActiveDesign}
                    onPointerDown={(event) => event.stopPropagation()}
                    disabled={isDownloadingDesign}
                  >
                    {isDownloadingDesign ? <Loader2 className="spin" size={16} /> : <Download size={16} />}
                  </button>
                  {isLayerPreview && (
                    <span className="layer-preview-badge">
                      {isLayerPreviewLoading ? "生成分层预览..." : "Figma 分层预览"}
                    </span>
                  )}
                  {snapEnabled && (
                    <div className="grid-overlay" style={toGridStyle(snapSize, activeDesign)} aria-hidden="true" />
                  )}
                  <div
                    className={isSliceMode ? "slice-overlay is-drawing" : "slice-overlay"}
                    onPointerDown={beginDraw}
                  >
                    {slices.map((slice) => (
                      <div
                        key={slice.id}
                        className={getSliceBoxClassName(slice, slice.id === selectedSliceId)}
                        style={toSliceStyle(slice, activeDesign)}
                        onPointerDown={(event) => beginMove(event, slice)}
                      >
                        <span className="slice-label">{slice.name || slice.id}</span>
                        {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                          <span
                            key={corner}
                            className={`resize-handle ${corner}`}
                            onPointerDown={(event) => beginResize(event, slice, corner)}
                          />
                        ))}
                      </div>
                    ))}
                    {draftSlice && (
                      <div className="slice-box is-draft" style={toSliceStyle(draftSlice, activeDesign)}>
                        <span className="slice-label">new slice</span>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="empty-canvas">
                  <ImageIcon size={48} />
                  <strong>等待 Image2 生成 UI 图</strong>
                  <span>先从左侧输入描述词，生成后进入切图状态</span>
                </div>
              )}
            </div>

            <section className="asset-dock">
              <div className="asset-dock-header">
                <div>
                  <strong>切图资产</strong>
                  <span>{isSliceMode ? "拖拽主图创建切图区域" : "点击切图后拖选区域"}</span>
                </div>
                <div>
                  <button onClick={setAllSlicesTransparent} disabled={!slices.length}>
                    全部透明
                  </button>
                  <button onClick={downloadAllSlices} disabled={!canExport || isPreparingAssets}>
                    {isPreparingAssets ? "打包中" : "导出切图包"}
                  </button>
                </div>
              </div>
              <div className="asset-list">
                {slices.length === 0 ? (
                  <span className="empty-asset">还没有切图区域</span>
                ) : (
                  slices.map((slice) => (
                    <button
                      key={slice.id}
                      className={getAssetItemClassName(slice, slice.id === selectedSliceId)}
                      onClick={() => setSelectedSliceId(slice.id)}
                    >
                      {activeDesign ? (
                        <SliceAssetPreview design={activeDesign} slice={slice} />
                      ) : (
                        <span className="asset-thumbnail">
                          <Scissors size={17} />
                        </span>
                      )}
                      <span>
                        <strong>{slice.name}</strong>
                        <small>{Math.round(slice.width)} x {Math.round(slice.height)}</small>
                      </span>
                      {slice.transparent && <em>透明</em>}
                      {!isSliceEnabled(slice) && <em className="is-muted">隐藏</em>}
                      <span
                        className="asset-visibility"
                        aria-label={`${isSliceEnabled(slice) ? "hide" : "show"} ${slice.name}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleSliceEnabled(slice.id);
                        }}
                      >
                        {isSliceEnabled(slice) ? <Eye size={14} /> : <EyeOff size={14} />}
                      </span>
                      <span
                        className="asset-delete"
                        aria-label={`delete ${slice.name}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          removeSlice(slice.id);
                        }}
                      >
                        <X size={14} />
                      </span>
                    </button>
                  ))
                )}
              </div>
            </section>
          </div>

          <aside className="right-panel">
            <section className="panel-section">
              <div className="panel-heading">
                <Layers3 size={17} />
                <span>图层切片</span>
              </div>
              <div className="figma-readiness">
                <span>
                  <strong>{sliceStats.total}</strong>
                  切片
                </span>
                <span>
                  <strong>{sliceStats.exportable}</strong>
                  导出
                </span>
                <span>
                  <strong>{sliceStats.transparent}</strong>
                  透明 PNG
                </span>
                <span>
                  <strong>{sliceStats.cleanBackground}</strong>
                  背景去重
                </span>
              </div>
              <div className={qualityWarnings.length ? "quality-panel has-warning" : "quality-panel"}>
                <div className="quality-heading">
                  <span>
                    {qualityWarnings.length ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
                    质量检查
                  </span>
                  <strong>{qualityStatusText}</strong>
                </div>
                {qualityIssues.length > 0 ? (
                  <div className="quality-list">
                    {qualityIssues.slice(0, 5).map((issue) => (
                      <button
                        key={issue.id}
                        className={issue.severity === "warning" ? "quality-item is-warning" : "quality-item"}
                        onClick={() => issue.sliceId && setSelectedSliceId(issue.sliceId)}
                      >
                        <span>{issue.severity === "warning" ? "检查" : "提示"}</span>
                        <strong>{issue.message}</strong>
                      </button>
                    ))}
                    {qualityIssues.length > 5 && <small>还有 {qualityIssues.length - 5} 项</small>}
                  </div>
                ) : (
                  <p>切片位置和导出设置正常</p>
                )}
              </div>
              <div className="slice-list">
                {slices.length === 0 ? (
                  <p className="empty-list">暂无切片</p>
                ) : (
                  slices.map((slice) => (
                    <button
                      key={slice.id}
                      className={getSliceRowClassName(slice, slice.id === selectedSliceId)}
                      onClick={() => setSelectedSliceId(slice.id)}
                    >
                      <span className="slice-chip">{slice.kind}</span>
                      <span className="slice-row-name">{slice.name}</span>
                      <span>{isSliceEnabled(slice) ? `${Math.round(slice.width)} x ${Math.round(slice.height)}` : "隐藏"}</span>
                    </button>
                  ))
                )}
              </div>
            </section>

            <section className="panel-section inspector">
              <div className="panel-heading">
                <Scissors size={17} />
                <span>切片属性</span>
              </div>
              {selectedSlice ? (
                <>
                  <div className="slice-preview-card">
                    {slicePreviewUrl ? (
                      <img src={slicePreviewUrl} alt={`${selectedSlice.name} preview`} />
                    ) : (
                      <span>生成切片预览...</span>
                    )}
                  </div>
                  <label>
                    名称
                    <input
                      value={selectedSlice.name}
                      onChange={(event) => updateSelectedSlice({ name: event.target.value })}
                    />
                  </label>
                  <div className="field-grid">
                    <label>
                      X
                      <input
                        type="number"
                        value={Math.round(selectedSlice.x)}
                        onChange={(event) => updateSelectedSlice({ x: Number(event.target.value) })}
                      />
                    </label>
                    <label>
                      Y
                      <input
                        type="number"
                        value={Math.round(selectedSlice.y)}
                        onChange={(event) => updateSelectedSlice({ y: Number(event.target.value) })}
                      />
                    </label>
                    <label>
                      W
                      <input
                        type="number"
                        value={Math.round(selectedSlice.width)}
                        onChange={(event) => updateSelectedSlice({ width: Number(event.target.value) })}
                      />
                    </label>
                    <label>
                      H
                      <input
                        type="number"
                        value={Math.round(selectedSlice.height)}
                        onChange={(event) => updateSelectedSlice({ height: Number(event.target.value) })}
                      />
                    </label>
                  </div>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={isSliceEnabled(selectedSlice)}
                      onChange={(event) => updateSelectedSlice({ enabled: event.target.checked })}
                    />
                    参与导出和分层预览
                  </label>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={selectedSlice.transparent}
                      onChange={(event) => updateSelectedSlice({ transparent: event.target.checked })}
                    />
                    透明切图
                  </label>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={selectedSlice.eraseFromBackground}
                      onChange={(event) => updateSelectedSlice({ eraseFromBackground: event.target.checked })}
                    />
                    后续背景去重
                  </label>
                </>
              ) : (
                <p className="empty-list">选择一个切片后编辑</p>
              )}
            </section>
          </aside>
        </div>
      </section>

      {figmaHandoff && (
        <div className="handoff-backdrop" role="dialog" aria-modal="true" aria-label="Figma import handoff">
          <section className="handoff-modal">
            <header>
              <div>
                {figmaHandoff.validation.ok ? <CheckCircle2 size={20} /> : <AlertCircle size={20} />}
                <strong>{figmaHandoff.validation.ok ? "Figma 包已下载" : "Figma 包未就绪"}</strong>
              </div>
              <button onClick={() => setFigmaHandoff(null)} aria-label="close handoff">
                <X size={18} />
              </button>
            </header>

            <div className="handoff-file">
              <span>{figmaHandoff.filename}</span>
              <small>
                {figmaHandoff.manifest.slices.length} slices · {figmaHandoff.files.length} package files ·{" "}
                {figmaHandoff.validation.ok ? "包校验通过" : `${figmaHandoff.validation.errors.length} 个问题`}
              </small>
            </div>

            <div className={figmaHandoff.validation.ok ? "handoff-validation" : "handoff-validation is-error"}>
              <strong>{figmaHandoff.validation.ok ? "可以导入 Figma" : "暂不下载，先处理问题"}</strong>
              <span>
                {figmaHandoff.validation.ok
                  ? `${figmaHandoff.validation.summary.transparentCount} 个透明切片，${figmaHandoff.validation.summary.cleanupCount} 个背景去重切片`
                  : figmaHandoff.validation.errors[0]?.message}
              </span>
            </div>

            {figmaHandoff.validation.issues.length > 0 && (
              <div className="handoff-issues">
                {figmaHandoff.validation.issues.slice(0, 4).map((issue) => (
                  <span key={`${issue.code}-${issue.path ?? issue.sliceId ?? issue.message}`}>
                    {issue.path ? `${issue.path}：` : ""}
                    {issue.message}
                  </span>
                ))}
              </div>
            )}

            {figmaHandoff.validation.ok && (
              <div className="handoff-checks">
                <span>
                  <CheckCircle2 size={15} />
                  clean-background.png
                </span>
                <span>
                  <CheckCircle2 size={15} />
                  manifest.json
                </span>
                <span>
                  <CheckCircle2 size={15} />
                  slices/*.png
                </span>
              </div>
            )}

            {figmaHandoff.downloaded && (
              <>
                <div className="handoff-command">
                  <span>导入前复验</span>
                  <code>{`npm run package:check -- ~/Downloads/${figmaHandoff.filename}`}</code>
                </div>
                <ol>
                  <li>
                    在 Figma 打开 <code>Plugins / Development / Import plugin from manifest...</code>
                  </li>
                  <li>
                    选择项目里的 <code>figma-plugin/manifest.json</code>
                  </li>
                  <li>
                    运行 <code>AI Image Generator Importer</code>
                  </li>
                  <li>
                    在插件里选择刚下载的 zip 包，然后点击 <code>导入 Figma</code>
                  </li>
                </ol>
              </>
            )}
          </section>
        </div>
      )}
    </main>
  );
}

type InteractionCorner = "nw" | "ne" | "sw" | "se";

function SliceAssetPreview({ design, slice }: { design: GeneratedDesign; slice: SliceBox }) {
  const [previewUrl, setPreviewUrl] = useState("");

  useEffect(() => {
    let objectUrl = "";
    let cancelled = false;

    const render = async () => {
      try {
        objectUrl = await renderSlicePreview(design, slice);
        if (!cancelled) {
          setPreviewUrl(objectUrl);
        }
      } catch {
        if (!cancelled) {
          setPreviewUrl("");
        }
      }
    };

    void render();

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [design, slice]);

  return (
    <span className="asset-thumbnail" aria-hidden="true">
      {previewUrl ? <img src={previewUrl} alt="" /> : <Scissors size={17} />}
    </span>
  );
}

function resizeSlice(origin: SliceBox, corner: InteractionCorner, dx: number, dy: number): SliceBox {
  const next = { ...origin };
  if (corner.includes("n")) {
    next.y = origin.y + dy;
    next.height = origin.height - dy;
  }
  if (corner.includes("s")) {
    next.height = origin.height + dy;
  }
  if (corner.includes("w")) {
    next.x = origin.x + dx;
    next.width = origin.width - dx;
  }
  if (corner.includes("e")) {
    next.width = origin.width + dx;
  }
  return next;
}

function clampSlice(slice: SliceBox, design: GeneratedDesign): SliceBox {
  const minSize = 24;
  const width = Math.max(minSize, Math.min(slice.width, design.width));
  const height = Math.max(minSize, Math.min(slice.height, design.height));
  return {
    ...slice,
    width,
    height,
    x: Math.max(0, Math.min(slice.x, design.width - width)),
    y: Math.max(0, Math.min(slice.y, design.height - height)),
  };
}

function clampAndSnapSlice(
  slice: SliceBox,
  design: GeneratedDesign,
  snap: { enabled: boolean; size: number },
): SliceBox {
  if (!snap.enabled) {
    return clampSlice(slice, design);
  }
  return clampSlice(
    {
      ...slice,
      x: snapValue(slice.x, snap.size),
      y: snapValue(slice.y, snap.size),
      width: Math.max(snap.size, snapValue(slice.width, snap.size)),
      height: Math.max(snap.size, snapValue(slice.height, snap.size)),
    },
    design,
  );
}

function snapPoint(point: { x: number; y: number } | null, snap: { enabled: boolean; size: number }) {
  if (!point || !snap.enabled) {
    return point;
  }
  return {
    x: snapValue(point.x, snap.size),
    y: snapValue(point.y, snap.size),
  };
}

function snapValue(value: number, size: number) {
  return Math.round(value / size) * size;
}

function sliceFromPoints(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
  design: GeneratedDesign,
) {
  const x1 = Math.max(0, Math.min(startX, design.width));
  const y1 = Math.max(0, Math.min(startY, design.height));
  const x2 = Math.max(0, Math.min(currentX, design.width));
  const y2 = Math.max(0, Math.min(currentY, design.height));
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

function getNextSliceId(slices: SliceBox[]) {
  const existing = new Set(slices.map((slice) => slice.id));
  let index = slices.length + 1;
  let id = `slice_${String(index).padStart(2, "0")}`;
  while (existing.has(id)) {
    index += 1;
    id = `slice_${String(index).padStart(2, "0")}`;
  }
  return id;
}

function getKeyboardAdjustment(event: KeyboardEvent) {
  const step = event.shiftKey ? 10 : 1;
  if (event.altKey) {
    switch (event.key) {
      case "ArrowLeft":
        return { dx: 0, dy: 0, dw: -step, dh: 0 };
      case "ArrowRight":
        return { dx: 0, dy: 0, dw: step, dh: 0 };
      case "ArrowUp":
        return { dx: 0, dy: 0, dw: 0, dh: -step };
      case "ArrowDown":
        return { dx: 0, dy: 0, dw: 0, dh: step };
      default:
        return null;
    }
  }

  switch (event.key) {
    case "ArrowLeft":
      return { dx: -step, dy: 0, dw: 0, dh: 0 };
    case "ArrowRight":
      return { dx: step, dy: 0, dw: 0, dh: 0 };
    case "ArrowUp":
      return { dx: 0, dy: -step, dw: 0, dh: 0 };
    case "ArrowDown":
      return { dx: 0, dy: step, dw: 0, dh: 0 };
    default:
      return null;
  }
}

function isSliceEnabled(slice: Pick<SliceBox, "enabled">) {
  return slice.enabled !== false;
}

function cloneSlices(slices: SliceBox[]) {
  return slices.map((slice) => ({ ...slice }));
}

function areSliceListsEqual(a: SliceBox[], b: SliceBox[]) {
  if (a.length !== b.length) {
    return false;
  }
  return a.every((slice, index) => JSON.stringify(slice) === JSON.stringify(b[index]));
}

function getValidSelectedSliceId(slices: SliceBox[], preferredId: string) {
  return slices.some((slice) => slice.id === preferredId) ? preferredId : slices[0]?.id ?? "";
}

function getSliceBoxClassName(slice: SliceBox, selected: boolean) {
  return ["slice-box", selected ? "is-selected" : "", isSliceEnabled(slice) ? "" : "is-disabled"]
    .filter(Boolean)
    .join(" ");
}

function getAssetItemClassName(slice: SliceBox, selected: boolean) {
  return ["asset-item", selected ? "is-active" : "", isSliceEnabled(slice) ? "" : "is-disabled"]
    .filter(Boolean)
    .join(" ");
}

function getSliceRowClassName(slice: SliceBox, selected: boolean) {
  return ["slice-row", selected ? "is-active" : "", isSliceEnabled(slice) ? "" : "is-disabled"]
    .filter(Boolean)
    .join(" ");
}

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName.toLowerCase();
  return tagName === "input" || tagName === "textarea" || target.isContentEditable;
}

function toImagePointFromRefs(
  image: HTMLImageElement | null,
  design: GeneratedDesign | null,
  clientX: number,
  clientY: number,
) {
  if (!image || !design) {
    return null;
  }
  const rect = image.getBoundingClientRect();
  return {
    x: ((clientX - rect.left) / rect.width) * design.width,
    y: ((clientY - rect.top) / rect.height) * design.height,
  };
}

function toSliceStyle(slice: Pick<SliceBox, "x" | "y" | "width" | "height">, design: GeneratedDesign) {
  return {
    left: `${(slice.x / design.width) * 100}%`,
    top: `${(slice.y / design.height) * 100}%`,
    width: `${(slice.width / design.width) * 100}%`,
    height: `${(slice.height / design.height) * 100}%`,
  };
}

function toGridStyle(size: number, design: GeneratedDesign) {
  return {
    backgroundSize: `${(size / design.width) * 100}% ${(size / design.height) * 100}%`,
  };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read reference image."));
    reader.readAsDataURL(file);
  });
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read project file."));
    reader.readAsText(file);
  });
}

function readStoredProject() {
  try {
    const raw = window.localStorage.getItem(projectStorageKey);
    return raw ? normalizeSavedProject(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function normalizeSavedProject(value: unknown): SavedProject | null {
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.generator)) {
    return null;
  }

  const mode = value.generator.mode === "image" ? "image" : "text";
  const ratio = ratioOptions.includes(value.generator.ratio as RatioPreset)
    ? (value.generator.ratio as RatioPreset)
    : "9:16";
  const customWidth = clampCustomDimension(getNumber(value.generator.customWidth, 900), 900);
  const customHeight = clampCustomDimension(getNumber(value.generator.customHeight, 1600), 1600);
  const count = countOptions.includes(Number(value.generator.count)) ? Number(value.generator.count) : 1;
  const candidates = Array.isArray(value.candidates)
    ? value.candidates.map(normalizeDesign).filter((design): design is GeneratedDesign => Boolean(design))
    : [];
  const activeDesign = normalizeDesign(value.activeDesign);
  const slices = Array.isArray(value.slices) ? value.slices.map(normalizeSlice) : [];

  return {
    version: 1,
    savedAt: getString(value.savedAt) || new Date().toISOString(),
    generator: {
      mode,
      prompt: getString(value.generator.prompt),
      ratio,
      customWidth,
      customHeight,
      count,
      referenceName: getString(value.generator.referenceName),
      referenceImage: getString(value.generator.referenceImage),
    },
    candidates,
    activeDesign,
    slices,
    selectedSliceId: getString(value.selectedSliceId),
    previewZoom: Math.max(0.5, Math.min(2, getNumber(value.previewZoom, 1))),
    snapEnabled: value.snapEnabled === true,
    snapSize: [4, 8, 16].includes(getNumber(value.snapSize, 8)) ? getNumber(value.snapSize, 8) : 8,
  };
}

function createPackageBuildError(message: string): PackageValidationResult {
  const issue = {
    severity: "error" as const,
    code: "package-build-failed",
    message,
  };

  return {
    ok: false,
    issues: [issue],
    errors: [issue],
    warnings: [],
    summary: {
      fileCount: 0,
      sliceCount: 0,
      transparentCount: 0,
      cleanupCount: 0,
      missingFileCount: 0,
    },
  };
}

function normalizeDesign(value: unknown): GeneratedDesign | null {
  if (!isRecord(value)) {
    return null;
  }
  const width = getNumber(value.width, 0);
  const height = getNumber(value.height, 0);
  const imageUrl = getString(value.imageUrl);
  if (!imageUrl || width <= 0 || height <= 0) {
    return null;
  }

  return {
    id: getString(value.id) || `design_${Date.now()}`,
    prompt: getString(value.prompt),
    mode: value.mode === "image" ? "image" : "text",
    ratio: ratioOptions.includes(value.ratio as RatioPreset) ? (value.ratio as RatioPreset) : "9:16",
    width,
    height,
    imageUrl,
    provider: getString(value.provider) || undefined,
    createdAt: getString(value.createdAt) || new Date().toISOString(),
  };
}

function getRatioLabel(value: RatioPreset) {
  return value === "custom" ? "自定义" : value;
}

function clampCustomDimension(value: number, fallback: number) {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(customDimensionMin, Math.min(customDimensionMax, Math.round(value)));
}

function normalizeSlice(value: unknown): SliceBox {
  const slice = isRecord(value) ? value : {};
  return {
    id: getString(slice.id) || `slice_${Date.now()}`,
    name: getString(slice.name) || getString(slice.id) || "slice",
    kind: normalizeSliceKind(slice.kind),
    assetPath: getString(slice.assetPath) || undefined,
    x: getNumber(slice.x, 0),
    y: getNumber(slice.y, 0),
    width: Math.max(1, getNumber(slice.width, 1)),
    height: Math.max(1, getNumber(slice.height, 1)),
    enabled: slice.enabled !== false,
    transparent: slice.transparent === true,
    eraseFromBackground: slice.eraseFromBackground === true,
    confidence: getNumber(slice.confidence, 1),
  };
}

function normalizeSliceKind(value: unknown): SliceBox["kind"] {
  const allowed = ["title", "button", "icon", "card", "chart", "list", "tab", "custom"];
  return allowed.includes(String(value)) ? (value as SliceBox["kind"]) : "custom";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getString(value: unknown) {
  return typeof value === "string" ? value : "";
}

function getNumber(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function downloadPackage(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
