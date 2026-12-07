// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";
import { usePopover } from "../../components/hooks/use-popover";
import type { HostStore } from "../../state/store";

/**
 * Lists the skills in the model's context; clicking one opens its content.
 *
 * @param store receives the open request and supplies the view path of the conversation on screen
 * @param skills the skill names, in the order they were loaded
 * @param onClose called on Escape, a click outside, or after a row opens its skill
 * @returns the skills popover
 */
function SkillsPopover({
  store,
  skills,
  onClose,
}: {
  store: HostStore;
  skills: readonly string[];
  onClose: () => void;
}): ReactNode {
  const { ref } = usePopover<HTMLDivElement>(onClose);

  return (
    <div
      ref={ref}
      className="omp-popover omp-popover-body omp-skills-popover"
      role="dialog"
      aria-label={l10n.t("Skills in context")}
      tabIndex={-1}
    >
      <div className="omp-control-header">
        <h2 className="omp-control-title">
          <Icon name="zap" />
          {l10n.t("Skills in context")}
        </h2>
        <span className="omp-control-value">{skills.length}</span>
      </div>
      <div className="omp-skills">
        {skills.map((name) => (
          <button
            key={name}
            type="button"
            className="omp-skill"
            title={l10n.t("Open {0} in an editor tab", name)}
            onClick={() => {
              // The row names the skill; the path says which transcript lists it.
              store.sendIntent({ kind: "openSkill", name, path: store.viewPath() });
              onClose();
            }}
          >
            <span className="omp-skill-name">{name}</span>
            <Icon name="go-to-file" />
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Keeps the skills' dock button and its popover together. The dock shows the
 * control only while the conversation on screen has skills in context.
 *
 * @param store the store receiving the open request
 * @param skills the skill names, in the order they were loaded
 * @param isOpen whether the dock's shared popover state selects the skills
 * @param onToggle toggles the skills while closing any other dock popover
 * @param onClose dismisses the skills on Escape, a click outside, or opening one
 * @returns the skills button and, while open, its popover without a layout wrapper
 */
export function SkillsControl({
  store,
  skills,
  isOpen,
  onToggle,
  onClose,
}: {
  store: HostStore;
  skills: readonly string[];
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
}): ReactNode {
  // The count is visible; the label says the same in words.
  const label = l10n.t("Skills in context: {0}", skills.length);

  return (
    <>
      <button
        type="button"
        className="omp-dock-chip"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={onToggle}
      >
        <Icon name="zap" />
        <span aria-hidden>{skills.length}</span>
      </button>
      {isOpen ? <SkillsPopover store={store} skills={skills} onClose={onClose} /> : null}
    </>
  );
}
