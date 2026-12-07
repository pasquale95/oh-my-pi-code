// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ReactNode } from "react";
import type { SettingsPageEntry, SettingValue } from "../../../protocol/settings-page";
import { Icon } from "../../components/Icon/Icon";
import { SettingList } from "../SettingList/SettingList";
import { SettingTextField } from "../SettingTextField/SettingTextField";

/**
 * The control that edits one setting, picked by the kind of its value: a
 * switch, a choice between a few options, a list of text items, or a field.
 * Switches and choices change at once; lists and fields own their drafts.
 *
 * @param entry the setting to edit
 * @param labelId id of the element that names the setting
 * @param onChange called with the new value; returns the id of the edit it sends
 * @returns the control
 */
export function SettingControl({
  entry,
  labelId,
  onChange,
}: {
  entry: SettingsPageEntry;
  labelId: string;
  onChange: (value: SettingValue) => number;
}): ReactNode {
  // A boolean is a switch, the same one the composer popovers use.
  if (entry.type === "boolean") {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={entry.value === true}
        aria-labelledby={labelId}
        className="omp-ios-switch"
        disabled={entry.disabled}
        data-on={entry.value === true || undefined}
        onClick={() => onChange(entry.value !== true)}
      >
        <span className="omp-ios-switch-thumb" />
      </button>
    );
  }

  // A choice is a dropdown: one control that holds any number of languages.
  if (entry.options) {
    // The native arrow sits at a fixed inner margin, so an icon replaces it at the field's own padding.
    return (
      <span className="omp-setting-select">
        <select
          className="omp-setting-input"
          data-kind="choice"
          aria-labelledby={labelId}
          value={String(entry.value)}
          disabled={entry.disabled}
          onChange={(event) => onChange(event.currentTarget.value)}
        >
          {entry.options.map((option) => (
            <option key={option} value={option}>
              {entry.optionLabels?.[option] ?? option}
            </option>
          ))}
        </select>
        <Icon name="chevron-down" />
      </span>
    );
  }

  // A list and a typed value keep a draft, so each has its own component.
  if (entry.type === "array") {
    return <SettingList entry={entry} labelId={labelId} onChange={onChange} />;
  }

  return <SettingTextField entry={entry} labelId={labelId} onChange={onChange} />;
}
