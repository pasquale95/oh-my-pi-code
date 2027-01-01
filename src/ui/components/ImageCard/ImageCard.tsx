// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useState, type ReactNode } from "react";
import type { ImageContent } from "../../../protocol/omp";
import { ImageOverlay } from "../ImageOverlay/ImageOverlay";

/**
 * One attached-image card in the shared card grammar — the composer strip
 * and user transcript bubbles. Keyboard or pointer activation opens the
 * shared modal viewer when its image loaded successfully.
 *
 * @param image the base64 image content to preview and zoom
 * @param label the card's name, e.g. "Image 1"
 * @param remove the trailing control slot — the composer's remove button
 * @returns the image card and, while open, its shared modal viewer
 */
export function ImageCard({
  image,
  label = l10n.t("Image"),
  remove,
}: {
  image: ImageContent;
  label?: string;
  remove?: ReactNode;
}): ReactNode {
  const [size, setSize] = useState<{ width: number; height: number } | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [failedSource, setFailedSource] = useState<string>();
  const src = `data:${image.mimeType};base64,${image.data}`;

  if (failedSource === src) {
    return (
      <span className="omp-attach-card omp-attach-image omp-attach-image-unavailable" role="status">
        <span className="omp-attach-card-name">{l10n.t("Image unavailable")}</span>
        {remove}
      </span>
    );
  }

  return (
    <>
      <span
        className="omp-attach-card omp-attach-image"
        role="button"
        tabIndex={0}
        title={l10n.t("View image")}
        aria-label={l10n.t("View {0}", label)}
        onClick={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <img
          className="omp-attach-image-thumb"
          src={src}
          alt=""
          aria-hidden
          draggable={false}
          onLoad={(event) => {
            // Values are read before any state update because React may replay
            // the updater after the load event's currentTarget is cleared.
            const width = event.currentTarget.naturalWidth;
            const height = event.currentTarget.naturalHeight;
            setSize({ width, height });
          }}
          onError={() => {
            // A persisted reference can outlive its image bytes; do not offer a broken viewer.
            setSize(undefined);
            setOpen(false);
            setFailedSource(src);
          }}
        />
        <span className="omp-attach-card-name">{label}</span>
        {size ? (
          <span className="omp-attach-image-dims">
            {size.width}×{size.height}
          </span>
        ) : null}
        {remove}
      </span>
      {open ? <ImageOverlay src={src} label={label} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
