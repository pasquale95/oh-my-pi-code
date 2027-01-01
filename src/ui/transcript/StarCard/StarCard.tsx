// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { EXTENSION_DISPLAY_NAME } from "../../../protocol/branding";
import { Icon } from "../../components/Icon/Icon";

/**
 * Invites the user to star the project on GitHub, drawn on the same surface as a tip.
 *
 * @param onStar called when the user asks to open the project's GitHub page
 * @param onLater called when the user asks to see the card again later
 * @param onDismiss called when the user closes the card
 * @returns the star card
 */
export function StarCard({
  onStar,
  onLater,
  onDismiss,
}: {
  onStar: () => void;
  onLater: () => void;
  onDismiss: () => void;
}): ReactNode {
  return (
    <div className="omp-tips-carousel omp-star-card">
      <section className="omp-tips" aria-label={l10n.t("Star the project on GitHub")}>
        <span className="omp-tip-badge">
          <Icon name="star-full" />
        </span>
        <span className="omp-tip-label">{l10n.t("Enjoying {0}?", EXTENSION_DISPLAY_NAME)}</span>
        <button
          type="button"
          className="omp-icon-button omp-tips-close"
          aria-label={l10n.t("Close")}
          title={l10n.t("Close")}
          onClick={onDismiss}
        >
          <Icon name="close" />
        </button>
        <div className="omp-star-body">
          <p>
            {l10n.t(
              "A star on GitHub helps other people find it, and gives us the energy to keep making it better.",
            )}
          </p>
          <div className="omp-star-actions">
            <button type="button" className="omp-primary-button omp-star-action" onClick={onStar}>
              <Icon name="github" />
              {l10n.t("Star on GitHub")}
            </button>
            <button type="button" className="omp-secondary-button" onClick={onLater}>
              {l10n.t("Maybe later")}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
