// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * File-kind icons for @-mention rows, from the material-icon-theme icon
 * set. VSCode does not expose its file-icon theme to extensions or webviews
 * (`getIconClasses` is internal), so the extension ships material-icon-theme's
 * SVGs + lookup manifest as static webview assets (see esbuild.mjs's
 * copyStaticAssets) and the webview resolves icon NAMES the same way VSCode
 * does: basename rule, then progressive-extension rules, then the default.
 * The app fetches the manifest after its first render and refreshes icon
 * consumers when it resolves; before then lookup falls back to generic "file".
 */

interface FileIconManifest {
  // Icon names keyed by exact file name.
  fileNames: Record<string, string>;
  // Icon names keyed by file extension.
  fileExtensions: Record<string, string>;
  // Icon used when neither map matches.
  file: string;
}

let manifest: FileIconManifest | undefined;

/**
 * Fetches the manifest from its injected webview URI. Fire-and-forget at
 * startup is fine: `resolveIconName` degrades to the default icon until it
 * resolves.
 *
 * @param manifestUri webview URI of the copied file-icons-manifest.json
 */
export async function loadFileIconManifest(manifestUri: string): Promise<void> {
  try {
    const response = await fetch(manifestUri);
    if (!response.ok) {
      return;
    }
    const data = (await response.json()) as {
      fileNames?: Record<string, string>;
      fileExtensions?: Record<string, string>;
    };
    manifest = {
      fileNames: data.fileNames ?? {},
      fileExtensions: data.fileExtensions ?? {},
      file: "file",
    };
  } catch {
    // Unreachable manifest: stay on the generic icon.
  }
}

/**
 * Tells whether the icon theme is loaded, for views that keep drawn icons and must redraw them then.
 *
 * @returns true once the manifest resolved
 */
export function hasFileIcons(): boolean {
  return manifest !== undefined;
}

/**
 * VSCode's material-icon-theme lookup: lowercase basename → fileNames rule
 * → longest-to-shortest extension-suffix rule (multi-dot keys like
 * `test.ts` exist) → the generic file icon. Pure so tests can inject a
 * manifest.
 *
 * @param m the (possibly partial) manifest to look up in
 * @param path the file path a mention points at
 * @returns the icon name (e.g. "typescript"), never undefined
 */
export function resolveIconName(
  m: Pick<FileIconManifest, "fileNames" | "fileExtensions" | "file"> | undefined,
  path: string,
): string {
  if (!m) {
    return "file";
  }
  const base = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  const byName = m.fileNames[base];
  if (byName) {
    return byName;
  }

  // Walk every dot boundary so "app.test.ts" tries "test.ts" then "ts".
  let dot = base.indexOf(".");
  while (dot !== -1) {
    const byExt = m.fileExtensions[base.slice(dot + 1)];
    if (byExt) {
      return byExt;
    }
    dot = base.indexOf(".", dot + 1);
  }

  return m.file || "file";
}

/**
 * Resolves the current path against the loaded manifest.
 *
 * @param path the file path to resolve
 * @returns the icon name for the path
 */
function fileIconFor(path: string): string {
  return resolveIconName(manifest, path);
}

/**
 * Webview URI of the SVG for a path's icon; empty base URI yields an empty
 * src the <img> simply fails to load.
 *
 * @param baseUri the webview base URI
 * @param path the file path to resolve
 * @returns the SVG URI, or an empty string without a base URI
 */
export function fileIconUrl(baseUri: string, path: string): string {
  return baseUri ? `${baseUri}/${fileIconFor(path)}.svg` : "";
}
