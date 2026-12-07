// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";
import { fileIconUrl } from "../../helpers/file-icon";

/**
 * Renders a themed file icon or a generic fallback.
 *
 * @param props the file icon inputs
 * @param props.path the workspace-relative file path
 * @returns the file icon
 */
export function FileIcon({ path }: { path: string }): ReactNode {
  // Use the configured icon theme only when its base URI is available.
  const baseUri = window.__OMP_SETTINGS__?.fileIconsBaseUri;
  return baseUri ? (
    <img
      className="omp-file-icon"
      src={fileIconUrl(baseUri, path)}
      width={16}
      height={16}
      alt=""
      aria-hidden
    />
  ) : (
    <Icon name="file" />
  );
}
