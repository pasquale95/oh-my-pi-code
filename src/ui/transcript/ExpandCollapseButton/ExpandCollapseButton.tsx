// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";

/** A clipped transcript section with a fold control of its own. */
export type ExpandableSection = "thinking" | "notice" | "input" | "output";

/**
 * Names the fold control of one section, so translators get a whole phrase.
 *
 * @param section the clipped section the control belongs to
 * @param expanded whether the section currently shows all of its content
 * @returns the translated action naming its section
 */
function controlName(section: ExpandableSection, expanded: boolean): string {
  switch (section) {
    case "thinking":
      return expanded ? l10n.t("Collapse thinking") : l10n.t("Expand thinking");
    case "notice":
      return expanded ? l10n.t("Collapse notice") : l10n.t("Expand notice");
    case "input":
      return expanded ? l10n.t("Collapse input") : l10n.t("Expand input");
    case "output":
      return expanded ? l10n.t("Collapse output") : l10n.t("Expand output");
  }
}

/**
 * Renders the icon button that expands or collapses a clipped transcript
 * section. The caller owns the state, so each section keeps its own rules
 * for when it has more to show.
 *
 * @param expanded whether the section currently shows all of its content
 * @param section what the section holds, named in the button's label and tooltip
 * @param onToggle called when the reader asks for the other state
 * @returns the fold or unfold button
 */
export function ExpandCollapseButton({
  expanded,
  section,
  onToggle,
}: {
  expanded: boolean;
  section: ExpandableSection;
  onToggle: () => void;
}): ReactNode {
  const name = controlName(section, expanded);

  return (
    <button
      type="button"
      className="omp-icon-button"
      aria-label={name}
      title={name}
      aria-expanded={expanded}
      onClick={onToggle}
    >
      <Icon name={expanded ? "fold" : "unfold"} />
    </button>
  );
}
