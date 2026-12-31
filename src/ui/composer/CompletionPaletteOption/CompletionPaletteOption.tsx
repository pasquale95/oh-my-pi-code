// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ReactNode } from "react";
import { Icon, VendorMark } from "../../components/Icon/Icon";
import type { PaletteOption } from "../helpers/palette-items";
import { vendorOf } from "../helpers/vendor";
import { RoleChip } from "../RoleChip/RoleChip";

/**
 * Renders one selectable completion row.
 *
 * @param props the option, selection state and pick callback
 * @returns the completion row
 */
export function CompletionPaletteOption({
  option,
  isSelected,
  onPick,
}: {
  option: PaletteOption;
  isSelected: boolean;
  onPick: (option: PaletteOption) => void;
}): ReactNode {
  // Prefer a file icon, then a model vendor mark, then the option glyph.
  const vendor = option.model ? vendorOf(option.model.name) : undefined;
  return (
    <div
      role="option"
      aria-selected={isSelected}
      aria-checked={option.isActive}
      className="omp-palette-item"
      data-open={option.isOpen}
      onMouseDown={(event) => {
        event.preventDefault();
        onPick(option);
      }}
    >
      {option.imgSrc ? (
        <img className="omp-file-icon" src={option.imgSrc} alt="" aria-hidden />
      ) : vendor ? (
        <VendorMark mark={vendor.mark} />
      ) : (
        <Icon name={option.icon} kind={option.kind} />
      )}
      {option.model?.roles ? (
        <span className="omp-model-name">
          <span className="omp-palette-primary">{option.primary}</span>
          {option.model.roles.map(({ role, label, auto }) => (
            <RoleChip key={role} role={role} label={label} isAuto={auto} />
          ))}
        </span>
      ) : (
        <span className="omp-palette-primary">{option.primary}</span>
      )}
      {option.hint ? <span className="omp-palette-hint">{option.hint}</span> : null}
      {option.secondary ? <span className="omp-palette-secondary">{option.secondary}</span> : null}
      {option.isActive ? <Icon name="check" /> : null}
    </div>
  );
}
