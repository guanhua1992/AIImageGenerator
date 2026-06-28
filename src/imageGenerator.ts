import type { GeneratedDesign, GenerationMode, RatioPreset, SliceBox } from "./types";

const ratioSizes: Record<Exclude<RatioPreset, "custom">, { width: number; height: number }> = {
  "1:1": { width: 1080, height: 1080 },
  "4:3": { width: 1200, height: 900 },
  "3:4": { width: 900, height: 1200 },
  "9:16": { width: 900, height: 1600 },
  "16:9": { width: 1600, height: 900 },
};

export function getCanvasSize(ratio: RatioPreset, customSize?: { width?: number; height?: number }) {
  if (ratio === "custom") {
    return {
      width: normalizeCanvasSide(customSize?.width, 900),
      height: normalizeCanvasSide(customSize?.height, 1600),
    };
  }
  return ratioSizes[ratio];
}

export async function generateMockUIImage(params: {
  prompt: string;
  mode: GenerationMode;
  ratio: RatioPreset;
  width?: number;
  height?: number;
}): Promise<GeneratedDesign> {
  const { width, height } = getCanvasSize(params.ratio, params);
  const safePrompt = escapeXml(params.prompt.trim() || "宠物健康打卡 APP 首页，清爽轻柔，卡片式 UI");
  const imageUrl = createMockDesignSvg({ width, height, prompt: safePrompt, ratio: params.ratio });

  await wait(650);

  return {
    id: `design_${Date.now()}`,
    prompt: params.prompt,
    mode: params.mode,
    ratio: params.ratio,
    width,
    height,
    imageUrl,
    createdAt: new Date().toISOString(),
  };
}

export function createInitialSlices(design: GeneratedDesign): SliceBox[] {
  const w = design.width;
  const h = design.height;
  const isPhone = isPhoneCanvas(design.ratio, w, h);
  const baseX = isPhone ? w * 0.11 : w * 0.08;
  const contentW = isPhone ? w * 0.78 : w * 0.84;

  if (!isPhone) {
    return [
      makeSlice("slice_01", "hero-title", "title", baseX + contentW * 0.03, h * 0.12, contentW * 0.36, h * 0.11, 0.88),
      makeSlice("slice_02", "primary-card", "card", baseX + contentW * 0.04, h * 0.31, contentW * 0.28, h * 0.22, 0.83),
      makeSlice("slice_03", "chart-panel", "chart", baseX + contentW * 0.36, h * 0.29, contentW * 0.33, h * 0.27, 0.8),
      makeSlice("slice_04", "side-visual", "icon", baseX + contentW * 0.72, h * 0.24, contentW * 0.18, h * 0.28, 0.76),
      makeSlice("slice_05", "cta-button", "button", baseX + contentW * 0.04, h * 0.62, contentW * 0.22, h * 0.08, 0.84),
    ];
  }

  return [
    makeSlice("slice_01", "page-title", "title", baseX + contentW * 0.06, h * 0.105, contentW * 0.42, h * 0.07, 0.9),
    makeSlice("slice_02", "pet-icon", "icon", baseX + contentW * 0.58, h * 0.205, contentW * 0.27, h * 0.16, 0.86),
    makeSlice("slice_03", "check-button", "button", baseX + contentW * 0.08, h * 0.395, contentW * 0.82, h * 0.07, 0.92),
    makeSlice("slice_04", "trend-chart", "chart", baseX + contentW * 0.08, h * 0.525, contentW * 0.82, h * 0.18, 0.78),
    makeSlice("slice_05", "feed-item-a", "list", baseX + contentW * 0.08, h * 0.755, contentW * 0.7, h * 0.066, 0.79),
    makeSlice("slice_06", "tab-center", "tab", baseX + contentW * 0.45, h * 0.9, contentW * 0.12, h * 0.052, 0.74),
  ];
}

function makeSlice(
  id: string,
  name: string,
  kind: SliceBox["kind"],
  x: number,
  y: number,
  width: number,
  height: number,
  confidence: number,
): SliceBox {
  return {
    id,
    name,
    kind,
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
    enabled: true,
    transparent: kind === "icon" || kind === "button" || kind === "tab",
    eraseFromBackground: kind === "icon" || kind === "button" || kind === "tab",
    confidence,
  };
}

function createMockDesignSvg(input: { width: number; height: number; prompt: string; ratio: RatioPreset }) {
  const { width, height, prompt, ratio } = input;
  const isPhone = isPhoneCanvas(ratio, width, height);
  const frameX = isPhone ? width * 0.11 : width * 0.08;
  const frameY = isPhone ? height * 0.055 : height * 0.08;
  const frameW = isPhone ? width * 0.78 : width * 0.84;
  const frameH = isPhone ? height * 0.89 : height * 0.82;
  const radius = Math.min(frameW, frameH) * 0.045;
  const title = prompt.length > 21 ? `${prompt.slice(0, 20)}...` : prompt;

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#f7efd5"/>
        <stop offset="0.46" stop-color="#f6f1c2"/>
        <stop offset="1" stop-color="#d8faed"/>
      </linearGradient>
      <linearGradient id="panel" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fff2b5"/>
        <stop offset="1" stop-color="#d5fbef"/>
      </linearGradient>
      <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="22" stdDeviation="24" flood-color="#a57b50" flood-opacity="0.20"/>
      </filter>
    </defs>
    <rect width="${width}" height="${height}" fill="#f4f6f3"/>
    <rect x="${frameX}" y="${frameY}" width="${frameW}" height="${frameH}" rx="${radius}" fill="url(#panel)" filter="url(#shadow)"/>
    <circle cx="${frameX + frameW * 0.78}" cy="${frameY + frameH * 0.12}" r="${frameW * 0.038}" fill="#eff7f2" stroke="#d9d4ba" stroke-width="${frameW * 0.008}"/>
    <circle cx="${frameX + frameW * 0.9}" cy="${frameY + frameH * 0.12}" r="${frameW * 0.038}" fill="#fff6e8" stroke="#ead2b8" stroke-width="${frameW * 0.008}"/>
    <text x="${frameX + frameW * 0.1}" y="${frameY + frameH * 0.13}" font-family="Inter, Arial, sans-serif" font-size="${frameW * 0.09}" font-weight="800" fill="#262016">拉粑粑记录</text>
    <text x="${frameX + frameW * 0.1}" y="${frameY + frameH * 0.18}" font-family="Inter, Arial, sans-serif" font-size="${frameW * 0.034}" fill="#8c805d">${title}</text>
    <text x="${frameX + frameW * 0.12}" y="${frameY + frameH * 0.32}" font-family="Inter, Arial, sans-serif" font-size="${frameW * 0.04}" font-weight="700" fill="#766232">今日次数</text>
    <text x="${frameX + frameW * 0.12}" y="${frameY + frameH * 0.42}" font-family="Inter, Arial, sans-serif" font-size="${frameW * 0.17}" font-weight="900" fill="#221a12">2</text>
    <text x="${frameX + frameW * 0.24}" y="${frameY + frameH * 0.415}" font-family="Inter, Arial, sans-serif" font-size="${frameW * 0.04}" fill="#3d3224">次</text>
    <g transform="translate(${frameX + frameW * 0.62} ${frameY + frameH * 0.26})">
      <ellipse cx="${frameW * 0.12}" cy="${frameW * 0.19}" rx="${frameW * 0.14}" ry="${frameW * 0.095}" fill="#7b4222"/>
      <ellipse cx="${frameW * 0.12}" cy="${frameW * 0.11}" rx="${frameW * 0.11}" ry="${frameW * 0.075}" fill="#9b5a30"/>
      <ellipse cx="${frameW * 0.12}" cy="${frameW * 0.04}" rx="${frameW * 0.072}" ry="${frameW * 0.05}" fill="#b46b3b"/>
      <circle cx="${frameW * 0.075}" cy="${frameW * 0.18}" r="${frameW * 0.014}" fill="#231711"/>
      <circle cx="${frameW * 0.17}" cy="${frameW * 0.18}" r="${frameW * 0.014}" fill="#231711"/>
      <path d="M ${frameW * 0.096} ${frameW * 0.22} Q ${frameW * 0.12} ${frameW * 0.235} ${frameW * 0.145} ${frameW * 0.22}" stroke="#231711" stroke-width="${frameW * 0.01}" fill="none" stroke-linecap="round"/>
    </g>
    <rect x="${frameX + frameW * 0.08}" y="${frameY + frameH * 0.39}" width="${frameW * 0.84}" height="${frameH * 0.078}" rx="${frameH * 0.039}" fill="#3b241a"/>
    <circle cx="${frameX + frameW * 0.42}" cy="${frameY + frameH * 0.429}" r="${frameW * 0.028}" fill="#fff7e1"/>
    <text x="${frameX + frameW * 0.47}" y="${frameY + frameH * 0.441}" font-family="Inter, Arial, sans-serif" font-size="${frameW * 0.042}" font-weight="700" fill="#fff7e1">记录一次</text>
    <text x="${frameX + frameW * 0.1}" y="${frameY + frameH * 0.54}" font-family="Inter, Arial, sans-serif" font-size="${frameW * 0.04}" font-weight="700" fill="#44675e">最近7天趋势</text>
    <path d="M ${frameX + frameW * 0.1} ${frameY + frameH * 0.66} L ${frameX + frameW * 0.22} ${frameY + frameH * 0.61} L ${frameX + frameW * 0.34} ${frameY + frameH * 0.64} L ${frameX + frameW * 0.47} ${frameY + frameH * 0.56} L ${frameX + frameW * 0.62} ${frameY + frameH * 0.63} L ${frameX + frameW * 0.82} ${frameY + frameH * 0.58}" stroke="#43b68e" stroke-width="${frameW * 0.012}" fill="none" stroke-linecap="round"/>
    ${[0.22, 0.34, 0.47, 0.62, 0.82].map((p, i) => `<circle cx="${frameX + frameW * p}" cy="${frameY + frameH * ([0.61, 0.64, 0.56, 0.63, 0.58][i])}" r="${frameW * 0.014}" fill="#43b68e"/>`).join("")}
    <text x="${frameX + frameW * 0.1}" y="${frameY + frameH * 0.75}" font-family="Inter, Arial, sans-serif" font-size="${frameW * 0.04}" font-weight="800" fill="#33251e">最近记录</text>
    ${[0, 1, 2].map((item) => {
      const y = frameY + frameH * (0.795 + item * 0.058);
      return `<g>
        <ellipse cx="${frameX + frameW * 0.14}" cy="${y}" rx="${frameW * 0.028}" ry="${frameW * 0.018}" fill="#8d4c25"/>
        <text x="${frameX + frameW * 0.2}" y="${y + frameW * 0.01}" font-family="Inter, Arial, sans-serif" font-size="${frameW * 0.032}" font-weight="700" fill="#47372c">${item === 0 ? "今天 08:30" : item === 1 ? "今天 01:15" : "昨天 18:45"}</text>
        <rect x="${frameX + frameW * 0.74}" y="${y - frameW * 0.025}" width="${frameW * 0.09}" height="${frameW * 0.045}" rx="${frameW * 0.023}" fill="${item === 0 ? "#dcf8de" : item === 1 ? "#fff2c6" : "#e4f1ff"}"/>
      </g>`;
    }).join("")}
    <g>
      ${[0.18, 0.38, 0.58, 0.78].map((p, i) => {
        const x = frameX + frameW * p;
        const y = frameY + frameH * 0.935;
        const active = i === 2;
        return `<g>
          <circle cx="${x}" cy="${y - frameW * 0.025}" r="${active ? frameW * 0.045 : frameW * 0.028}" fill="${active ? "#ffc83f" : "#f4f2e6"}" stroke="#d7cfb6" stroke-width="${frameW * 0.004}"/>
          <text x="${x - frameW * 0.035}" y="${y + frameW * 0.05}" font-family="Inter, Arial, sans-serif" font-size="${frameW * 0.026}" font-weight="700" fill="#7b6f5d">${["首页", "统计", "记录", "我的"][i]}</text>
        </g>`;
      }).join("")}
    </g>
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function normalizeCanvasSide(value: unknown, fallback: number) {
  const numberValue = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numberValue)) {
    return fallback;
  }
  return Math.max(256, Math.min(4096, Math.round(numberValue)));
}

function isPhoneCanvas(ratio: RatioPreset, width: number, height: number) {
  return ratio === "9:16" || ratio === "3:4" || (ratio === "custom" && height >= width * 1.15);
}

function escapeXml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
