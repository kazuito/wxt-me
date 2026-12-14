import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { META_FILE } from "../index.ts";
import type { BuildMeta } from "../protocol/index.ts";

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  meta?: BuildMeta;
  manifest?: Record<string, any>;
}

export function readBuildMeta(dir: string): BuildMeta | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, META_FILE), "utf8")) as BuildMeta;
  } catch {
    return undefined;
  }
}

function referencedFiles(manifest: Record<string, any>): string[] {
  const files: string[] = [];
  const add = (value: unknown) => {
    if (typeof value === "string" && value && !/^https?:/.test(value))
      files.push(value.replace(/^\//, "").split(/[?#]/)[0]!);
  };
  const addIcons = (icons: unknown) => {
    if (typeof icons === "string") add(icons);
    else if (icons && typeof icons === "object") Object.values(icons).forEach(add);
  };
  add(manifest.background?.service_worker);
  for (const script of manifest.content_scripts ?? []) {
    (script.js ?? []).forEach(add);
    (script.css ?? []).forEach(add);
  }
  add(manifest.action?.default_popup);
  addIcons(manifest.action?.default_icon);
  add(manifest.options_page);
  add(manifest.options_ui?.page);
  add(manifest.side_panel?.default_path);
  add(manifest.devtools_page);
  Object.values(manifest.chrome_url_overrides ?? {}).forEach(add);
  for (const page of manifest.sandbox?.pages ?? []) add(page);
  addIcons(manifest.icons);
  if (manifest.default_locale) add(`_locales/${manifest.default_locale}/messages.json`);
  return files;
}

export function validateBuild(dir: string, expected?: Partial<BuildMeta>): ValidationResult {
  const errors: string[] = [];
  let manifest: Record<string, any> | undefined;
  try {
    manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  } catch (error) {
    return { ok: false, errors: [`manifest.json: ${(error as Error).message}`] };
  }
  for (const file of referencedFiles(manifest!)) {
    if (!existsSync(join(dir, file))) errors.push(`missing ${file}`);
  }
  const meta = readBuildMeta(dir);
  if (!meta?.buildId || !meta.projectId) {
    errors.push(`missing ${META_FILE}`);
  } else {
    for (const key of ["buildId", "projectId", "kind"] as const) {
      if (expected?.[key] !== undefined && meta[key] !== expected[key]) {
        errors.push(`${key} is ${meta[key]}, expected ${expected[key]}`);
      }
    }
    const worker = manifest!.background?.service_worker;
    if (typeof worker !== "string") {
      errors.push("no background service worker");
    } else if (existsSync(join(dir, worker)) && !bundleContains(dir, worker, meta.buildId)) {
      errors.push(`build ${meta.buildId} is not embedded in ${worker}`);
    }
  }
  return { ok: errors.length === 0, errors, meta, manifest };
}

function bundleContains(dir: string, entry: string, needle: string): boolean {
  const source = readFileSync(join(dir, entry), "utf8");
  if (source.includes(needle)) return true;
  const imports = [...source.matchAll(/(?:import|from)\s*\(?\s*["']([^"']+\.js)["']/g)].map((match) => match[1]!);
  return imports.some((specifier) => {
    const path = join(dir, specifier.replace(/^\//, ""));
    return existsSync(path) && readFileSync(path, "utf8").includes(needle);
  });
}

export function expectedName(manifest: Record<string, any> | undefined): string | undefined {
  const name = manifest?.name;
  return typeof name === "string" && !name.startsWith("__MSG_") ? name : undefined;
}
