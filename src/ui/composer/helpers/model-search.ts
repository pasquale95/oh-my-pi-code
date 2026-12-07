// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ModelSummary } from "../../../protocol/webview-messages";
import { searchByFields } from "../../helpers/field-search";

/**
 * Searches a model catalog by provider, name, and ID.
 *
 * @param models catalog entries to search
 * @param query typed search query
 * @returns matching catalog entries in ranked, stable order
 */
export function searchModels(
  models: readonly ModelSummary[],
  query: string,
): readonly ModelSummary[] {
  return searchByFields(models, query, (model) => [model.provider, model.name, model.id]);
}
