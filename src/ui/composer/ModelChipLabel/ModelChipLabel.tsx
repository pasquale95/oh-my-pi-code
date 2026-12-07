// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ReactNode } from "react";
import { Icon, VendorMark } from "../../components/Icon/Icon";
import { providerIconOf, vendorOf } from "../helpers/vendor";

/**
 * The inside of a model chip: who serves the model, then who made it and its
 * short name. Unknown providers and vendors fall back to the neutral chip icon.
 *
 * @param provider the provider id omp reports, when known
 * @param modelName the model's display name or id, used to find its vendor
 * @param label the text shown for the model
 * @returns the provider half, divider and model half of the chip
 */
export function ModelChipLabel({
  provider,
  modelName,
  label,
}: {
  provider: string | undefined;
  modelName: string | undefined;
  label: string;
}): ReactNode {
  const providerMark = providerIconOf(provider);
  const vendor = vendorOf(modelName);

  return (
    <>
      {provider ? (
        <span className="omp-provider">
          {providerMark ? <VendorMark mark={providerMark.mark} /> : <Icon name="chip" />}
          <span className="omp-provider-name">{provider}</span>
        </span>
      ) : (
        <Icon name="chip" />
      )}
      <span className="omp-pill-divider" aria-hidden />
      {vendor ? (
        <span className="omp-vendor-mark omp-vendor-mark-model">
          <VendorMark mark={vendor.mark} />
        </span>
      ) : (
        <Icon name="chip" />
      )}
      <span className="omp-pill-label">{label}</span>
    </>
  );
}
