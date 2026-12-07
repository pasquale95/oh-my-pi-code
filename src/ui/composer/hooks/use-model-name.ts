// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useEffect, useState } from "react";
import type { HostStore } from "../../state/store";
import { splitModelSelector } from "../helpers/vendor";

/**
 * Where a model's display name comes from: omp's catalog, kept by the host store.
 */
export type ModelCatalog = Pick<HostStore, "findModel">;

/**
 * Looks up the display name of a model omp reported as a `<provider>/<id>`
 * selector. The name is undefined until the catalog answers, when the
 * catalog does not list the model, and when no catalog is given.
 *
 * @param catalog the catalog to search, when one is available
 * @param selector the model selector, when the model is known
 * @returns the model's display name for this selector, when found
 */
export function useModelName(
  catalog: ModelCatalog | undefined,
  selector: string | undefined,
): string | undefined {
  // Remember which selector a name belongs to, so a changed model never shows the old name.
  const [found, setFound] = useState<{ selector: string; name: string | undefined }>();
  useEffect(() => {
    if (!catalog || !selector) {
      return;
    }
    let active = true;
    const { provider, id } = splitModelSelector(selector);
    catalog
      .findModel(provider, id)
      .then((model) => {
        if (active) {
          setFound({ selector, name: model?.name });
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [catalog, selector]);

  return found?.selector === selector ? found?.name : undefined;
}
