// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { BYTES_PER_MB, DROP_LIMITS_MB } from "../../../protocol/dropped-files";

// The image types models accept. Any other dropped file, SVG included, is attached as a copy.
const PROMPT_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/**
 * Sorts dropped files by how they are attached, in drop order and while they fit their limit.
 *
 * @param files the dropped files
 * @param imageBytes the size of the images the draft already holds
 * @param copyBytes the size of the copies the draft already holds
 * @returns the files to attach as pictures, the files to attach as copies, and those over a limit
 */
export function sortDroppedFiles(
  files: readonly File[],
  imageBytes: number,
  copyBytes: number,
): { images: File[]; copies: File[]; tooLarge: File[] } {
  const images: File[] = [];
  const copies: File[] = [];
  const tooLarge: File[] = [];

  for (const file of files) {
    // An empty image shows a model nothing, so it goes along as a file.
    if (PROMPT_IMAGE_TYPES.has(file.type) && file.size > 0) {
      if (
        file.size <= DROP_LIMITS_MB.image * BYTES_PER_MB &&
        imageBytes + file.size <= DROP_LIMITS_MB.images * BYTES_PER_MB
      ) {
        imageBytes += file.size;
        images.push(file);
      } else {
        tooLarge.push(file);
      }
    } else if (copyBytes + file.size <= DROP_LIMITS_MB.copies * BYTES_PER_MB) {
      copyBytes += file.size;
      copies.push(file);
    } else {
      tooLarge.push(file);
    }
  }

  return { images, copies, tooLarge };
}
