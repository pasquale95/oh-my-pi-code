// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BYTES_PER_MB, DROP_LIMITS_MB, type DroppedFile } from "../protocol/dropped-files";

/**
 * Checks a list of dropped files that came from the webview, which is untrusted.
 *
 * @param files the value the webview sent
 * @returns whether every entry is a named file and together they fit the copy limit
 */
export function areDroppedFiles(files: unknown): files is readonly DroppedFile[] {
  if (!Array.isArray(files) || files.length === 0) {
    return false;
  }

  // Count the bytes that arrived, not a size the webview claims.
  let bytes = 0;
  for (const file of files as Array<Partial<DroppedFile> | null>) {
    if (typeof file?.name !== "string" || !(file.data instanceof ArrayBuffer)) {
      return false;
    }
    bytes += file.data.byteLength;
  }

  return bytes <= DROP_LIMITS_MB.copies * BYTES_PER_MB;
}

/**
 * Reduces a dropped file's name to one that stays inside its folder and survives the prompt's
 * opened-file tag, whose reader trims the path.
 *
 * @param name the name the webview sent
 * @returns the last path segment, without control or reserved characters and outer spaces
 */
function safeFileName(name: string): string {
  const base = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  const safe = base.replace(/[\p{Cc}<>:"|?*]/gu, "_").trim();

  return /^\.{0,2}$/.test(safe) ? "file" : safe;
}

/**
 * Saves dropped files in the session's artifacts folder. A container sees that folder at the same
 * path, and deleting the session deletes it. Every file gets its own new folder, so a copy keeps
 * its name and never replaces another one.
 *
 * @param sessionFile the session file the artifacts folder is named after
 * @param files the files to save
 * @returns the absolute path of each copy, in the given order
 */
export async function saveDroppedFiles(
  sessionFile: string,
  files: readonly DroppedFile[],
): Promise<string[]> {
  // Create a folder that no earlier message used.
  const parent = join(sessionFile.slice(0, -".jsonl".length), "dropped-files");
  await mkdir(parent, { recursive: true });
  const folder = await mkdtemp(join(parent, "message-"));

  // A message goes out with all its files or not at all, so a failure leaves no copy behind.
  try {
    const paths: string[] = [];
    for (const [index, { name, data }] of files.entries()) {
      const fileFolder = join(folder, String(index + 1));
      const path = join(fileFolder, safeFileName(name));
      await mkdir(fileFolder);
      await writeFile(path, new Uint8Array(data));
      paths.push(path);
    }

    return paths;
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
}
