// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";

/**
 * The title row every generic request card opens with: an icon and the
 * agent's title on the left, and a close button on the right when the
 * request can be dismissed.
 *
 * @param icon the codicon name shown beside the title
 * @param title the agent's request title
 * @param announce whether assistive tech should read the title out when the card appears
 * @param onCancel dismisses the request; the close button is shown only when given
 * @returns the card header
 */
export function RequestHeader({
  icon,
  title,
  announce,
  onCancel,
}: {
  icon: string;
  title: string;
  announce?: boolean;
  onCancel?: () => void;
}): ReactNode {
  return (
    <div className="omp-control-header">
      <h2 className="omp-control-title">
        <Icon name={icon} />
        <span role={announce ? "alert" : undefined}>{title}</span>
      </h2>
      {onCancel ? (
        <button
          type="button"
          className="omp-icon-button"
          aria-label={l10n.t("Cancel")}
          title={l10n.t("Cancel")}
          onClick={onCancel}
        >
          <Icon name="close" />
        </button>
      ) : null}
    </div>
  );
}
