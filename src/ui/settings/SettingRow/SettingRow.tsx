// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useId, type ReactNode } from "react";
import type {
  SettingApplies,
  SettingsPageEntry,
  SettingsPageIntent,
} from "../../../protocol/settings-page";
import { Icon } from "../../components/Icon/Icon";
import { DensityPreview } from "../DensityPreview/DensityPreview";
import { SettingControl } from "../SettingControl/SettingControl";

/**
 * Says when a change takes effect, in the display language.
 *
 * @param applies when the setting takes effect
 * @returns the badge of the setting
 */
function appliesLabel(applies: SettingApplies): string {
  switch (applies) {
    case "restart":
      return l10n.t("Restart CLI");
    case "window":
      return l10n.t("Next window");
    default:
      return l10n.t("Immediate");
  }
}

// Edits are numbered across the whole page, so a control drawn again never reuses a number the host has answered.
let lastEditId = 0;

/**
 * One setting: its label and explanation on the left, its control on the
 * right. A setting with a stored value shows a marker and a button that removes it.
 *
 * @param entry the setting to show
 * @param sendIntent sends the change or the removal to the host
 * @returns the row of the setting
 */
export function SettingRow({
  entry,
  sendIntent,
}: {
  entry: SettingsPageEntry;
  sendIntent: (intent: SettingsPageIntent) => void;
}): ReactNode {
  const labelId = useId();

  return (
    // Free text and lists sit below their description, where they have room to grow.
    <div
      className="omp-setting-row"
      data-stacked={
        entry.type === "array" || (entry.type === "string" && !entry.options) || undefined
      }
      data-disabled={entry.disabled || undefined}
    >
      <div>
        <div className="omp-setting-title">
          {entry.isModified ? <span className="omp-setting-modified" aria-hidden /> : null}
          <span id={labelId}>{entry.title}</span>
          <span className="omp-setting-tag">{appliesLabel(entry.applies)}</span>
          {entry.isWorkspaceValue ? (
            <span className="omp-setting-tag">{l10n.t("Workspace")}</span>
          ) : null}
          {entry.isModified && !entry.disabled ? (
            <button
              type="button"
              className="omp-icon-button"
              aria-label={l10n.t("Remove the {0} override", entry.title)}
              title={l10n.t("Remove override")}
              onClick={() => sendIntent({ kind: "resetSetting", name: entry.name })}
            >
              <Icon name="discard" />
            </button>
          ) : null}
        </div>
        <div className="omp-setting-description">
          {/* Backticks mark code; every second piece of the split sits between a pair. */}
          {entry.description
            .split("`")
            .map((piece, index) => (index % 2 === 1 ? <code key={index}>{piece}</code> : piece))}
        </div>
      </div>
      <SettingControl
        entry={entry}
        labelId={labelId}
        onChange={(value) => {
          lastEditId += 1;
          sendIntent({ kind: "setSetting", name: entry.name, value, editId: lastEditId });

          return lastEditId;
        }}
      />
      {entry.name === "transcriptDensity" ? <DensityPreview density={String(entry.value)} /> : null}
    </div>
  );
}
