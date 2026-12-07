// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";
import { ModelChipLabel } from "../ModelChipLabel/ModelChipLabel";
import { levelLabel } from "../ThinkingPopover/ThinkingPopover";
import { shortModelName, splitModelSelector } from "../helpers/vendor";
import { type ModelCatalog, useModelName } from "../hooks/use-model-name";

/**
 * Shows a subagent's model as the main chat's model card does, as a fixed
 * value: provider, vendor and short name, then the thinking level when known.
 * Until omp's catalog supplies the display name, the card shows the model id.
 *
 * @param catalog the catalog supplying the model's display name, when available
 * @param model the `<provider>/<id>` selector omp reported, when known
 * @param thinkingLevel the thinking level omp reported, when the card should show it
 * @returns the model card
 */
export function FixedModel({
  catalog,
  model,
  thinkingLevel,
}: {
  catalog: ModelCatalog | undefined;
  model: string | undefined;
  thinkingLevel?: string;
}): ReactNode {
  // omp reports the model as one selector; the catalog supplies its display name.
  const fixed = model ? splitModelSelector(model) : undefined;
  const name = useModelName(catalog, model);

  // The model half mirrors the picker card; the thinking half follows it. A span keeps
  // the card valid inside a clickable Task row.
  return (
    <span className="omp-control-group">
      <span className="omp-pill omp-fixed-pill" title={name ?? model ?? l10n.t("Model unknown")}>
        {fixed ? (
          <ModelChipLabel
            provider={fixed.provider}
            modelName={name ?? fixed.model}
            label={name ? shortModelName(name) : fixed.model}
          />
        ) : (
          <>
            <Icon name="chip" />
            <span className="omp-pill-label">{l10n.t("Model unknown")}</span>
          </>
        )}
      </span>
      {thinkingLevel ? (
        <span
          className="omp-effort omp-fixed-effort"
          title={l10n.t("Thinking level of this agent")}
        >
          <span className="omp-pill-divider" aria-hidden />
          <span className="omp-effort-label">{levelLabel(thinkingLevel)}</span>
        </span>
      ) : null}
    </span>
  );
}
