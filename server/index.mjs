import http from "node:http";
import { createMockDesign, ratioSizes } from "./mock-design.mjs";

const port = Number(process.env.IMAGE2_LOCAL_PORT || 8787);
const providerUrl = process.env.IMAGE2_API_URL || "";
const providerKey = process.env.IMAGE2_API_KEY || "";
const defaultMaxImageBytes = 12 * 1024 * 1024;
const parsedMaxImageBytes = Number.parseInt(process.env.IMAGE2_MAX_IMAGE_BYTES || "", 10);
const maxImageBytes = Number.isFinite(parsedMaxImageBytes) && parsedMaxImageBytes > 0 ? parsedMaxImageBytes : defaultMaxImageBytes;

const server = http.createServer(async (request, response) => {
  try {
    if (request.method === "OPTIONS") {
      send(response, 204, "");
      return;
    }

    if (request.method === "GET" && request.url === "/api/health") {
      sendJson(response, 200, {
        ok: true,
        provider: providerUrl ? "custom-image2" : "mock",
        configured: Boolean(providerUrl),
      });
      return;
    }

    if (request.method === "POST" && request.url === "/api/generate") {
      const body = await readJson(request);
      const prompt = String(body.prompt || "").trim();
      const mode = body.mode === "image" ? "image" : "text";
      const { ratio, size } = resolveRequestedSize(body);
      const count = clamp(Number(body.count || 1), 1, 4);

      if (providerUrl) {
        const images = await generateWithCustomProvider({
          prompt,
          mode,
          ratio,
          count,
          width: size.width,
          height: size.height,
          referenceImage: body.referenceImage || null,
        });
        sendJson(response, 200, { provider: "custom-image2", images });
        return;
      }

      await wait(500);
      const images = Array.from({ length: count }, (_, index) =>
        createMockDesign({
          prompt: index === 0 ? prompt : `${prompt} 方案 ${index + 1}`,
          mode,
          ratio,
          width: size.width,
          height: size.height,
          index,
        }),
      );
      sendJson(response, 200, { provider: "mock", images });
      return;
    }

    sendJson(response, 404, { error: "Not found" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown server error";
    sendJson(response, 500, { error: message });
  }
});

server.listen(port, () => {
  console.log(`Image2 local API listening on http://localhost:${port}`);
  console.log(providerUrl ? "Using custom Image2 provider." : "Using built-in mock provider.");
});

async function generateWithCustomProvider(payload) {
  const headers = {
    "Content-Type": "application/json",
  };
  if (providerKey) {
    headers.Authorization = `Bearer ${providerKey}`;
  }

  const upstream = await fetch(providerUrl, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });

  if (!upstream.ok) {
    const text = await upstream.text();
    throw new Error(`Image2 provider failed with ${upstream.status}: ${text.slice(0, 220)}`);
  }

  const data = await upstream.json();
  return normalizeProviderImages(data, payload);
}

async function normalizeProviderImages(data, payload) {
  const rawImages = Array.isArray(data.images)
    ? data.images
    : Array.isArray(data.data)
      ? data.data
      : data.imageUrl || data.url || data.b64_json || data.base64 || data.dataUrl
        ? [data]
        : [];

  if (rawImages.length === 0) {
    throw new Error("Image2 provider response did not include images.");
  }

  return Promise.all(
    rawImages.slice(0, payload.count).map(async (image, index) => {
      const imageUrl = await normalizeProviderImageUrl(image, index);

      if (!imageUrl) {
        throw new Error(`Image2 provider image ${index + 1} has no URL or base64 data.`);
      }

      return {
        id: image.id || `design_${Date.now()}_${index + 1}`,
        prompt: image.prompt || payload.prompt,
        mode: payload.mode,
        ratio: payload.ratio,
        width: Number(image.width || payload.width),
        height: Number(image.height || payload.height),
        imageUrl,
        provider: "custom-image2",
        createdAt: new Date().toISOString(),
      };
    }),
  );
}

async function normalizeProviderImageUrl(image, index) {
  const directUrl = image.imageUrl || image.url || image.dataUrl;
  if (directUrl) {
    const value = String(directUrl);
    if (value.startsWith("data:")) {
      return value;
    }
    const resolvedUrl = resolveImageUrl(value);
    if (resolvedUrl) {
      return fetchImageAsDataUrl(resolvedUrl, index);
    }
    return value;
  }

  if (image.jpegBase64) {
    return toDataUrl(image.jpegBase64, "image/jpeg");
  }
  return toDataUrl(image.b64_json || image.base64 || image.pngBase64, image.mimeType || image.contentType || "image/png");
}

function resolveImageUrl(value) {
  try {
    const url = new URL(value, providerUrl);
    return /^https?:$/i.test(url.protocol) ? url.toString() : "";
  } catch {
    return "";
  }
}

async function fetchImageAsDataUrl(url, index) {
  const upstream = await fetch(url);
  if (!upstream.ok) {
    throw new Error(`Image2 provider image ${index + 1} download failed with ${upstream.status}`);
  }

  const contentType = String(upstream.headers.get("content-type") || "image/png").split(";")[0].trim();
  if (!contentType.startsWith("image/")) {
    throw new Error(`Image2 provider image ${index + 1} returned ${contentType || "unknown content type"}`);
  }

  const contentLength = Number(upstream.headers.get("content-length") || 0);
  if (Number.isFinite(contentLength) && contentLength > maxImageBytes) {
    throw new Error(`Image2 provider image ${index + 1} exceeds ${maxImageBytes} bytes`);
  }

  const buffer = Buffer.from(await upstream.arrayBuffer());
  if (buffer.byteLength > maxImageBytes) {
    throw new Error(`Image2 provider image ${index + 1} exceeds ${maxImageBytes} bytes`);
  }

  return `data:${contentType};base64,${buffer.toString("base64")}`;
}

function toDataUrl(base64, contentType = "image/png") {
  if (!base64) {
    return "";
  }
  if (String(base64).startsWith("data:")) {
    return String(base64);
  }
  const safeContentType = String(contentType || "image/png").split(";")[0].trim();
  return `data:${safeContentType.startsWith("image/") ? safeContentType : "image/png"};base64,${base64}`;
}

function isKnownRatio(value) {
  return Object.hasOwn(ratioSizes, value);
}

function resolveRequestedSize(body) {
  if (body.ratio === "custom") {
    return {
      ratio: "custom",
      size: {
        width: clampDimension(Number(body.width), 900),
        height: clampDimension(Number(body.height), 1600),
      },
    };
  }

  const ratio = isKnownRatio(body.ratio) ? body.ratio : "9:16";
  return {
    ratio,
    size: ratioSizes[ratio],
  };
}

function clampDimension(value, fallback) {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(256, Math.min(4096, Math.round(value)));
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.max(min, Math.min(max, Math.round(value)));
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sendJson(response, status, payload) {
  send(response, status, JSON.stringify(payload), "application/json; charset=utf-8");
}

function send(response, status, body, contentType = "text/plain; charset=utf-8") {
  response.writeHead(status, {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
    "Content-Type": contentType,
  });
  response.end(body);
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }
  if (chunks.length === 0) {
    return {};
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
