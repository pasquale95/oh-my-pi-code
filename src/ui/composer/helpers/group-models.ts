// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ModelSummary } from "../../../protocol/webview-messages";
import { searchModels } from "./model-search";

/** Provider-labelled models in ranked search order. */
export interface ModelGroup {
  // Provider whose models fill this group.
  readonly provider: string;
  // Matching models in ranked search order.
  readonly models: readonly ModelSummary[];
}

/**
 * Groups ranked model matches by provider, preserving both the provider's
 * first-appearance order and the ranked order within a provider.
 *
 * @param models the model catalog
 * @param query the typed model search query
 * @returns matching models grouped by provider
 */
export function groupModelsByProvider(
  models: readonly ModelSummary[],
  query: string,
): readonly ModelGroup[] {
  // Search order is relevance order; grouping by provider must not reorder it.
  const byProvider = new Map<string, ModelSummary[]>();
  for (const model of searchModels(models, query)) {
    const bucket = byProvider.get(model.provider);
    if (bucket) {
      bucket.push(model);
    } else {
      byProvider.set(model.provider, [model]);
    }
  }

  // Map insertion order preserves first-appearance provider order.
  return [...byProvider].map(([provider, groupModels]) => ({ provider, models: groupModels }));
}
