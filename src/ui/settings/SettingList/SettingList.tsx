// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useRef, useState, type ReactNode } from "react";
import type { SettingsPageEntry, SettingValue } from "../../../protocol/settings-page";
import { Icon } from "../../components/Icon/Icon";

/**
 * A list setting: a field that adds an item when it is left or Enter is pressed,
 * above the items as removable chips. Escape drops the typed item. Edits
 * start from the page's own copy of the list, which follows the host only once
 * the host has answered the last edit sent, so no edit undoes another.
 *
 * @param entry the setting to edit
 * @param labelId id of the element that names the setting
 * @param onChange called with the whole new list; returns the id of the edit it sends
 * @returns the field and the chips
 */
export function SettingList({
  entry,
  labelId,
  onChange,
}: {
  entry: SettingsPageEntry;
  labelId: string;
  onChange: (value: SettingValue) => number;
}): ReactNode {
  const [items, setItems] = useState(entry.value as readonly string[]);
  const [shownEntry, setShownEntry] = useState(entry);
  const [lastEditId, setLastEditId] = useState(0);
  const [draft, setDraft] = useState("");
  const cancelled = useRef(false);

  // A new entry means a host message. Answers are a cumulative id, so a message React skipped loses nothing.
  if (shownEntry !== entry) {
    setShownEntry(entry);
    if (lastEditId <= (entry.answeredEdit ?? 0)) {
      setItems(entry.value as readonly string[]);
    }
  }

  /**
   * Keeps the new list locally and sends it to the host.
   *
   * @param next the whole new list
   */
  const save = (next: readonly string[]) => {
    setItems(next);
    setLastEditId(onChange(next));
  };

  /** Adds the typed item, unless the field is empty or Escape dropped it. */
  const addDraft = () => {
    const item = draft.trim();
    setDraft("");
    if (item && !cancelled.current) {
      save([...items, item]);
    }
  };

  return (
    <div className="omp-setting-list">
      <input
        className="omp-setting-input"
        data-kind="text"
        value={draft}
        placeholder={entry.placeholder}
        aria-labelledby={labelId}
        spellCheck={false}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={addDraft}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            addDraft();
          }

          // The blur runs at once, so the flag only covers this one blur.
          if (event.key === "Escape") {
            setDraft("");
            cancelled.current = true;
            event.currentTarget.blur();
            cancelled.current = false;
          }
        }}
      />
      {items.length > 0 ? (
        <div className="omp-setting-chips">
          {items.map((item, index) => (
            <span className="omp-setting-chip" key={`${index}:${item}`}>
              {item}
              <button
                type="button"
                className="omp-icon-button"
                aria-label={l10n.t("Remove {0}", item)}
                onClick={() => save(items.filter((_, position) => position !== index))}
              >
                <Icon name="close" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
