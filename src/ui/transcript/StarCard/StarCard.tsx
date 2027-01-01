// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";

/**
 * Invites the user to star the project on GitHub, drawn on the same surface as a tip.
 *
 * @param onDone called once the user opens the GitHub page or closes the card
 * @returns the star card
 */
export function StarCard({ onDone }: { onDone: () => void }): ReactNode {
  return (
    <div className="omp-tips-carousel">
      <section className="omp-tips" aria-label={l10n.t("Star the project on GitHub")}>
        <span className="omp-tip-badge">
          <Icon name="star-full" />
        </span>
        <span className="omp-tip-label">{l10n.t("Enjoying Oh My Pi Code?")}</span>
        <button
          type="button"
          className="omp-icon-button omp-tips-close"
          aria-label={l10n.t("Close")}
          title={l10n.t("Close")}
          onClick={onDone}
        >
          <Icon name="close" />
        </button>
        <div className="omp-star-body">
          <p>
            {l10n.t(
              "A star on GitHub helps other people find it, and gives us the energy to keep making it better.",
            )}
          </p>
          {/* VS Code opens web links itself, so the host needs no message. */}
          <a
            className="omp-primary-button omp-star-link"
            href="https://github.com/pasquale95/oh-my-pi-code"
            onClick={onDone}
          >
            <Icon name="github" />
            {l10n.t("Star on GitHub")}
          </a>
        </div>
      </section>
    </div>
  );
}
