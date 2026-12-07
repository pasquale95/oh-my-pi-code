// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useState, type ReactNode } from "react";
import type { SettingsPageEntry, SettingsPageIntent } from "../../../protocol/settings-page";
import { Icon, OmpMark } from "../../components/Icon/Icon";
import { SettingRow } from "../SettingRow/SettingRow";

// Codicon of each page in the rail; a page without one gets the gear.
const PAGE_ICONS: Record<string, string> = {
  General: "settings-gear",
  Chat: "comment-discussion",
  Container: "package",
};

/**
 * The extension's settings page: a rail of pages on the left and the groups
 * of the selected page on the right. It draws what the host sends and keeps
 * only the selected page as its own state.
 *
 * @param version the extension version shown beside the logo
 * @param entries every extension setting in display order
 * @param sendIntent sends a change or a command to the host
 * @returns the settings page
 */
export function SettingsPage({
  version,
  entries,
  sendIntent,
}: {
  version: string;
  entries: readonly SettingsPageEntry[];
  sendIntent: (intent: SettingsPageIntent) => void;
}): ReactNode {
  // Pages and groups keep the order of their first setting, and are picked by id so two labels that translate the same never merge.
  const pages = [...new Set(entries.map((entry) => entry.page))];
  const [selectedPage, setSelectedPage] = useState<string>();
  const page = selectedPage !== undefined && pages.includes(selectedPage) ? selectedPage : pages[0];
  const pageEntries = entries.filter((entry) => entry.page === page);
  const groups = [...new Set(pageEntries.map((entry) => entry.group))];
  // A label travels with its id, so an id no entry carries falls back to its own text.
  const pageLabelOf = (id: string | undefined) =>
    entries.find((entry) => entry.page === id)?.pageLabel ?? id;
  const groupLabelOf = (id: string) =>
    pageEntries.find((entry) => entry.group === id)?.groupLabel ?? id;

  return (
    <div className="omp-settings">
      <nav className="omp-settings-rail" aria-label={l10n.t("Settings pages")}>
        <span className="omp-settings-mark">
          <OmpMark size={18} />
          {version ? <span className="omp-settings-version">v{version}</span> : null}
        </span>
        {pages.map((name) => (
          <button
            type="button"
            className="omp-settings-rail-item"
            aria-current={name === page ? "page" : undefined}
            onClick={() => setSelectedPage(name)}
            key={name}
          >
            <Icon name={PAGE_ICONS[name] ?? "gear"} />
            {pageLabelOf(name)}
          </button>
        ))}
        <button
          type="button"
          className="omp-settings-rail-item omp-settings-rail-external"
          title={l10n.t(
            "Models, approvals and tools are set in omp. Opens its settings in a terminal.",
          )}
          onClick={() => sendIntent({ kind: "openOmpSettings" })}
        >
          <Icon name="terminal" />
          {l10n.t("Agent settings")}
          <span className="omp-settings-rail-arrow">
            <Icon name="link-external" />
          </span>
        </button>
      </nav>
      <main className="omp-settings-content">
        <div className="omp-settings-column">
          <h1>{pageLabelOf(page)}</h1>
          {groups.map((group) => (
            <section key={group}>
              <h2>{groupLabelOf(group)}</h2>
              <div className="omp-settings-card">
                {pageEntries
                  .filter((entry) => entry.group === group)
                  .map((entry) => (
                    <SettingRow entry={entry} sendIntent={sendIntent} key={entry.name} />
                  ))}
              </div>
            </section>
          ))}
        </div>
      </main>
    </div>
  );
}
