// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * Size limits, in MB, for files dropped into one message.
 */
export const DROP_LIMITS_MB = {
  // Copies of non-image files together. They cross from the webview to the host in one message.
  copies: 20,
  // One dropped image, the same limit omp puts on an image file it reads.
  image: 20,
  // All images of the draft together. omp discards a prompt over 64 MB, and base64 adds a third.
  images: 40,
} as const;

// Bytes in one MB of the limits above.
export const BYTES_PER_MB = 1024 * 1024;

/**
 * One dropped file whose content the host saves as a copy, because a webview never learns its path.
 */
export interface DroppedFile {
  // File name as the operating system reported it.
  readonly name: string;
  // Raw file content.
  readonly data: ArrayBuffer;
}
