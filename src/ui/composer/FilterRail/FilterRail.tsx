// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ReactNode } from "react";

/** One icon of the rail, standing for one group of the list. */
interface RailFilter {
  // Identifies the group the icon shows or hides.
  readonly id: string;
  // Name of the group; its first letter stands in for a missing icon.
  readonly name: string;
  // What a click does, as the tooltip and the accessible name.
  readonly title: string;
  // Glyph of the group, when it has one of its own.
  readonly icon?: ReactNode;
}

/**
 * A column of icons that filters the grouped list next to it. A click turns a
 * group on or off, several can be on, and with none on the whole list shows.
 * With fewer than two groups there is nothing to filter, so nothing renders.
 *
 * @param label accessible name of the column
 * @param filters the groups to choose from
 * @param selected ids of the groups that are on
 * @param onToggle called with the id of the clicked group
 * @returns the column, or null when there is nothing to filter
 */
export function FilterRail({
  label,
  filters,
  selected,
  onToggle,
}: {
  label: string;
  filters: readonly RailFilter[];
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
}): ReactNode {
  if (filters.length < 2) {
    return null;
  }

  return (
    <div className="omp-filter-rail" role="group" aria-label={label}>
      {filters.map(({ id, name, title, icon }) => (
        <button
          key={id}
          type="button"
          className="omp-filter-button"
          aria-label={title}
          aria-pressed={selected.has(id)}
          title={title}
          // A click filters without taking the focus from the text being typed.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onToggle(id)}
        >
          {icon ?? <span aria-hidden>{name.charAt(0)}</span>}
        </button>
      ))}
    </div>
  );
}
