import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const pluginRoot = join(root, "figma-plugin");
const distDir = join(pluginRoot, "dist");

await mkdir(distDir, { recursive: true });

await esbuild.build({
  entryPoints: [join(pluginRoot, "src", "code.ts")],
  bundle: true,
  outfile: join(distDir, "code.js"),
  platform: "browser",
  target: "es2020",
  format: "iife",
  logLevel: "silent",
});

const uiBundle = await esbuild.build({
  entryPoints: [join(pluginRoot, "src", "ui.ts")],
  bundle: true,
  write: false,
  platform: "browser",
  target: "es2020",
  format: "iife",
  logLevel: "silent",
});

const template = await readFile(join(pluginRoot, "src", "ui.html"), "utf8");
const html = template.replace("<!-- UI_BUNDLE -->", `<script>${uiBundle.outputFiles[0].text}</script>`);
await writeFile(join(distDir, "ui.html"), html);

console.log("Figma plugin built in figma-plugin/dist");
