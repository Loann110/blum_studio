// Project paths: every directory the server reads or writes, in one place.
// Functions (not constants) so tests can point BLUM_DESIGNS at a temp dir.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";

export function root(): string {
  return path.resolve(process.env.BLUM_ROOT ?? process.cwd());
}
// The user's .env sits next to the designs folder: the repo root for a clone
// (git-ignored), ~/BlumStudio/.env for an installed package, which an update
// would wipe if it lived in the package dir.
export function envFile(): string {
  return path.join(path.dirname(designsDir()), ".env");
}
// Keys like PEXELS_API_KEY come from .env (Settings writes them there);
// variables already set in the shell win, and a missing file changes nothing.
const shell = new Set<string>();
const fromFile = new Set<string>();
export function loadDotEnv(): void {
  if (typeof process.loadEnvFile !== "function") return; // Node < 20.12
  for (const name of Object.keys(process.env)) shell.add(name);
  try {
    process.loadEnvFile(envFile());
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  for (const name of Object.keys(readDotEnv() ?? {})) if (!shell.has(name)) fromFile.add(name);
}

function readDotEnv(): Record<string, string> | null {
  if (typeof parseEnv !== "function") return null; // Node < 20.12
  try {
    return parseEnv(fs.readFileSync(envFile(), "utf-8")) as Record<string, string>;
  } catch {
    return {}; // no .env (or unreadable): it defines nothing
  }
}

// The agent's MCP process runs for hours: a key the HTTP server saved or removed in .env counts at its next use.
// The shell still wins, and a name the file never held is left alone.
export function reloadDotEnv(names: string[]): void {
  const found = readDotEnv();
  if (!found) return;
  for (const name of names) {
    if (shell.has(name)) continue;
    if (name in found) {
      process.env[name] = found[name];
      fromFile.add(name);
    } else if (fromFile.has(name)) {
      delete process.env[name];
      fromFile.delete(name);
    }
  }
}
// From a git clone keep designs next to the code; from an installed package
// (no .git) the package dir is wiped on every update, so keep them in the
// user's folder instead. BLUM_DESIGNS overrides both.
export function designsDir(): string {
  const override = process.env.BLUM_DESIGNS;
  if (override) return override;
  try {
    if (fs.existsSync(path.join(root(), ".git"))) return path.join(root(), "designs");
  } catch {
    // An unreadable root falls through to the user folder.
  }
  return path.join(os.homedir(), "BlumStudio", "designs");
}
export function mediaDir(): string {
  return path.join(designsDir(), "media");
}
export function assetsDir(): string {
  return process.env.BLUM_ASSETS ?? path.join(root(), "assets");
}
export function uiDir(): string {
  return path.join(root(), "ui");
}

export function renderBundle(): string {
  return path.join(uiDir(), "dist", "render.bundle.js");
}
export function renderCss(): string {
  return path.join(uiDir(), "render", "render.css");
}
export function renderFontsCss(): string {
  return path.join(uiDir(), "render", "fonts.css");
}
export function fontsDir(): string {
  return path.join(assetsDir(), "fonts");
}
export function stickersDir(): string {
  return path.join(assetsDir(), "stickers");
}
export function designRulesFile(): string {
  return path.join(assetsDir(), "design-rules.json");
}
export function photosFile(): string {
  return path.join(assetsDir(), "photos.json");
}
