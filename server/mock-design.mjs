export const ratioSizes = {
  "1:1": { width: 1080, height: 1080 },
  "4:3": { width: 1200, height: 900 },
  "3:4": { width: 900, height: 1200 },
  "9:16": { width: 900, height: 1600 },
  "16:9": { width: 1600, height: 900 },
};

export function createMockDesign({ prompt, mode, ratio, width, height, index = 0 }) {
  const size = resolveCanvasSize(ratio, width, height);
  width = size.width;
  height = size.height;
  const safePrompt = escapeXml(prompt?.trim() || "宠物健康打卡 APP 首页，清爽轻柔，卡片式 UI");
  const imageUrl = createMockDesignSvg({
    width,
    height,
    prompt: safePrompt,
    ratio,
    accentShift: index,
  });

  return {
    id: `design_${Date.now()}_${index + 1}`,
    prompt,
    mode,
    ratio,
    width,
    height,
    imageUrl,
    provider: "mock",
    createdAt: new Date().toISOString(),
  };
}

function createMockDesignSvg(input) {
  const { width, height, prompt, ratio, accentShift } = input;
  const isPhone = ratio === "9:16" || ratio === "3:4" || (ratio === "custom" && height >= width * 1.15);
  const frameX = isPhone ? width * 0.11 : width * 0.08;
  const frameY = isPhone ? height * 0.055 : height * 0.08;
  const frameW = isPhone ? width * 0.78 : width * 0.84;
  const frameH = isPhone ? height * 0.89 : height * 0.82;
  const radius = Math.min(frameW, frameH) * 0.045;
  const title = prompt.length > 21 ? `${prompt.slice(0, 20)}...` : prompt;
  const activeColor = ["#ffc83f", "#f18b69", "#6bd9b3", "#9bb7ff"][accentShift % 4];
  const darkButton = ["#3b241a", "#283838", "#39294b", "#1f2a20"][accentShift % 4];

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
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
    <rect x="${frameX + frameW * 0.08}" y="${frameY + frameH * 0.39}" width="${frameW * 0.84}" height="${frameH * 0.078}" rx="${frameH * 0.039}" fill="${darkButton}"/>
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
          <circle cx="${x}" cy="${y - frameW * 0.025}" r="${active ? frameW * 0.045 : frameW * 0.028}" fill="${active ? activeColor : "#f4f2e6"}" stroke="#d7cfb6" stroke-width="${frameW * 0.004}"/>
          <text x="${x - frameW * 0.035}" y="${y + frameW * 0.05}" font-family="Inter, Arial, sans-serif" font-size="${frameW * 0.026}" font-weight="700" fill="#7b6f5d">${["首页", "统计", "记录", "我的"][i]}</text>
        </g>`;
      }).join("")}
    </g>
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function resolveCanvasSize(ratio, width, height) {
  if (ratio === "custom") {
    return {
      width: clampCanvasSide(width, 900),
      height: clampCanvasSide(height, 1600),
    };
  }
  return ratioSizes[ratio] ?? ratioSizes["9:16"];
}

function clampCanvasSide(value, fallback) {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) {
    return fallback;
  }
  return Math.max(256, Math.min(4096, Math.round(numberValue)));
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
