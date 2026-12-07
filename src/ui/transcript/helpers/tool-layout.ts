// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";

/** An image opened in the shared viewer. */
export interface ImagePreview {
  // Source of the image shown in the shared viewer.
  readonly src: string;
  // Accessible label describing the image.
  readonly label: string;
}

/**
 * Reports whether the copied input is taller than its collapsed preview.
 *
 * @param input the element holding the copied input
 * @param lines the lines the collapsed input preview shows
 * @returns whether the input has lines beyond the preview
 */
export function inputOverflows(input: HTMLElement, lines: number): boolean {
  const lineHeight = Number.parseFloat(getComputedStyle(input).lineHeight);
  return (
    (input.textContent?.split("\n").length ?? 0) > lines ||
    (lineHeight > 0 &&
      (input.firstElementChild?.getBoundingClientRect().height ?? 0) > lineHeight * lines + 1)
  );
}

/**
 * Hides chips cut at the right edge or wrapped onto the hidden line, and flags that chips are missing.
 *
 * @param metadata the heading's metadata element holding the chip row
 */
export function markChipOverflow(metadata: HTMLElement): void {
  // A chip cut at the right edge or wrapped onto the hidden line is hidden whole,
  // and an ellipsis says chips are missing.
  const chips = metadata.firstElementChild;
  let overflow = false;
  if (chips) {
    const row = chips.getBoundingClientRect();
    for (const chip of Array.from(chips.children)) {
      const bounds = chip.getBoundingClientRect();
      const clipped = bounds.right > row.right + 1;
      chip.toggleAttribute("data-clipped", clipped);
      overflow ||= clipped || bounds.top >= row.bottom;
    }
  }
  metadata.toggleAttribute("data-overflow", overflow);
}

/**
 * Finds the first visible text and how far its first line box sits below the element's top.
 *
 * Padding above the first text line, such as a note's, shifts the line grid, so the
 * preview shows whole lines counted from where the visible text actually starts.
 *
 * @param element the native output element
 * @param lineHeight the line height of the output, in pixels
 * @param top the element's top edge
 * @returns the first visible text node, if any, and the offset of its first line box
 */
function firstTextLineOffset(
  element: HTMLElement,
  lineHeight: number,
  top: number,
): { text: Node | null; offset: number } {
  // Find the first rendered text node.
  const text = element.ownerDocument
    .createTreeWalker(element, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.textContent?.trim() && (node.parentElement?.getClientRects().length ?? 0) > 0
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP,
    })
    .nextNode();

  // The text's first line box starts half the leading above its glyphs.
  let offset = 0;
  if (text) {
    const range = element.ownerDocument.createRange();
    range.selectNodeContents(text);
    const line = range.getClientRects()[0];
    if (line) {
      offset = Math.max(0, line.top - (lineHeight - line.height) / 2 - top);
    }
  }
  return { text, offset };
}

/**
 * Grows a preview that ends just inside the bottom padding and border of a block around the first text.
 *
 * A block around the first text, such as a note, whose last text line fits shows its
 * bottom padding and border too, so the preview does not cut an otherwise complete frame.
 *
 * @param element the native output element
 * @param text the first visible text node, if any
 * @param top the element's top edge
 * @param height the preview height so far
 * @returns the preview height that completes the block's frame, or the given height
 */
function closeCutFrame(
  element: HTMLElement,
  text: Node | null,
  top: number,
  height: number,
): number {
  for (let block = text?.parentElement; block && block !== element; block = block.parentElement) {
    const style = getComputedStyle(block);
    const frame =
      Number.parseFloat(style.paddingBottom) + Number.parseFloat(style.borderBottomWidth);
    const below = block.getBoundingClientRect().bottom - (top + height);
    if (below > 0 && below <= frame + 1) {
      return height + below;
    }
  }
  return height;
}

/**
 * Measures how far the first row of thumbnails extends when the output starts with images.
 *
 * @param element the native output element
 * @param top the element's top edge
 * @returns the bottom of the first thumbnail row below the element's top, or 0 without one
 */
function thumbnailRowBottom(element: HTMLElement, top: number): number {
  const images = element.querySelector<HTMLElement>(".tv-imgs");
  const imageBounds = images?.getBoundingClientRect();
  let bottom = 0;
  if (images && imageBounds && Math.abs(imageBounds.top - top) < 1) {
    const rowTop = imageBounds.top;
    for (let index = 0; index < images.children.length; index++) {
      const thumbnailBounds = images.children[index]!.getBoundingClientRect();
      if (Math.abs(thumbnailBounds.top - rowTop) < 1) {
        bottom = Math.max(bottom, thumbnailBounds.bottom - top);
      }
    }
  }
  return bottom;
}

/**
 * Computes the height of the collapsed output preview.
 *
 * @param element the native output element
 * @param lineHeight the line height of the output, in pixels
 * @param lines the lines the collapsed output preview shows
 * @returns the preview height in pixels
 */
export function outputPreviewHeight(
  element: HTMLElement,
  lineHeight: number,
  lines: number,
): number {
  const top = element.getBoundingClientRect().top;

  // Image-first output previews the complete first thumbnail row; text after the gallery never enlarges it.
  const thumbnails = thumbnailRowBottom(element, top);
  if (thumbnails > 0) {
    return Math.max(lineHeight * lines, thumbnails);
  }

  // Text-first output starts at its first text line and closes a frame cut only in its padding.
  const { text, offset } = firstTextLineOffset(element, lineHeight, top);
  return closeCutFrame(element, text, top, offset + lineHeight * lines);
}

/**
 * Captures native image failures before the browser leaves an unusable broken-image button.
 *
 * @param event the image's load or error event
 * @returns whether the event came from a tool result image
 */
export function markImageState(event: Event): boolean {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.classList.contains("tv-img")) {
    return false;
  }
  const button = image.closest("button");
  if (button) {
    const unavailable = event.type === "error";
    button.toggleAttribute("data-omp-image-unavailable", unavailable);
    button.disabled = unavailable;
    button.setAttribute(
      "aria-label",
      unavailable ? l10n.t("Image unavailable") : l10n.t("View {0}", image.alt),
    );
  }
  return true;
}

/**
 * Routes a click on a native image button into the shared viewer instead of a blocked popup.
 *
 * @param event the click event
 * @returns the image to preview, or undefined when the click is elsewhere or the image is unusable
 */
export function clickedImage(event: MouseEvent): ImagePreview | undefined {
  const target = event.target;
  if (!(target instanceof Element)) {
    return undefined;
  }
  const button = target.closest<HTMLButtonElement>(".tv-imgs button");
  const image = button?.querySelector<HTMLImageElement>(".tv-img");
  if (!image) {
    return undefined;
  }
  event.preventDefault();
  event.stopPropagation();
  if (button?.disabled || !image.complete || image.naturalWidth === 0) {
    return undefined;
  }
  return {
    src: image.currentSrc || image.src,
    label: image.alt || l10n.t("Tool result image"),
  };
}
