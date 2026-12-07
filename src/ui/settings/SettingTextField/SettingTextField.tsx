// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useRef, useState, type ReactNode } from "react";
import type { SettingsPageEntry, SettingValue } from "../../../protocol/settings-page";

/**
 * A field for one text or count setting. The value is sent when the field is
 * left or Enter is pressed, so a half-typed value is never stored; Escape
 * drops the draft. Once the host has answered a save, saved or refused, the
 * field shows the stored value again, unless the user typed on after the save.
 * An update about anything else leaves a typed draft alone.
 *
 * @param entry the setting to edit
 * @param labelId id of the element that names the setting
 * @param onChange called with the new value; returns the id of the edit it sends
 * @returns the field
 */
export function SettingTextField({
  entry,
  labelId,
  onChange,
}: {
  entry: SettingsPageEntry;
  labelId: string;
  onChange: (value: SettingValue) => number;
}): ReactNode {
  const isNumber = entry.type === "number";
  const stored = String(entry.value);
  const [draft, setDraft] = useState(stored);
  const [shownEntry, setShownEntry] = useState(entry);
  const [lastSave, setLastSave] = useState<{ editId: number; draft: string }>();
  const cancelled = useRef(false);

  // A new entry means a host message. Answers are a cumulative id, so a message React skipped loses nothing.
  if (shownEntry !== entry) {
    const saveAnswered = lastSave !== undefined && lastSave.editId <= (entry.answeredEdit ?? 0);
    const untouched = draft === String(shownEntry.value);
    if (untouched || (saveAnswered && draft === lastSave.draft)) {
      setDraft(stored);
    }
    setShownEntry(entry);
  }

  /** Sends the draft when it is a new valid value, or puts the stored value back. */
  const commit = () => {
    const text = draft.trim();
    const count = Number(text);

    // Escape, an unchanged value and a count that is not positive change nothing.
    if (
      cancelled.current ||
      text === stored ||
      (isNumber && !(Number.isInteger(count) && count >= 1))
    ) {
      setDraft(stored);
      return;
    }
    setLastSave({ editId: onChange(isNumber ? count : text), draft });
  };

  return (
    <input
      className="omp-setting-input"
      data-kind={isNumber ? "number" : "text"}
      type={isNumber ? "number" : "text"}
      min={isNumber ? 1 : undefined}
      value={draft}
      placeholder={entry.placeholder}
      aria-labelledby={labelId}
      disabled={entry.disabled}
      spellCheck={false}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.currentTarget.blur();
        }

        // The blur runs at once, so the flag only covers this one blur.
        if (event.key === "Escape") {
          setDraft(stored);
          cancelled.current = true;
          event.currentTarget.blur();
          cancelled.current = false;
        }
      }}
    />
  );
}
