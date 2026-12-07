// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { RpcSessionState } from "../../../protocol/omp";

/**
 * OpenAI model ids (gpt-*, chatgpt-*, o1/o3/o4 SKUs, codex-*, or openai/*) —
 * mirrors pi-catalog's `isOpenAIModelId`, duplicated here because the
 * webview cannot import server-side packages.
 *
 * @param modelId the model identifier to check
 * @returns whether the identifier belongs to an OpenAI model
 */
function isOpenAiModelId(modelId: string): boolean {
  return (
    /(^|\/)(?:gpt|chatgpt|codex)[-.]/i.test(modelId) ||
    /(^|\/)o[134](?:[-.]|$)/i.test(modelId) ||
    modelId.toLowerCase().includes("openai/")
  );
}

/**
 * True when `/fast` has a service-tier knob to toggle for `model` — a
 * client-side port of pi-ai's `serviceTierFamily`, kept in sync by hand.
 * Lets the dock disable the switch immediately on model switch, before
 * the user has to try it and get told "unavailable" after the fact.
 * Fireworks and GitHub Copilot are excluded from the inferred-OpenAI
 * check (Fireworks has its own priority-only control; Copilot proxies
 * OpenAI models but rejects the `service_tier` field).
 *
 * @param model the active model, if a session exists
 * @returns whether `/fast` is supported for the model
 */
export function isFastModeSupported(model: RpcSessionState["model"]): boolean {
  if (!model) {
    return false;
  }
  if (model.provider === "openrouter") {
    const id = model.id.toLowerCase();

    return id.startsWith("anthropic/") || id.startsWith("google/") || id.startsWith("openai/");
  }
  if (model.provider === "openai" || model.provider === "openai-codex") {
    return true;
  }
  if (model.api === "anthropic-messages") {
    return true;
  }
  if (model.provider === "google" || model.provider === "google-vertex") {
    return true;
  }
  if (model.provider === "fireworks" || model.provider === "github-copilot") {
    return false;
  }
  const isOpenAiApi =
    model.api === "openai-completions" ||
    model.api === "openai-responses" ||
    model.api === "openai-codex-responses";

  return isOpenAiApi && isOpenAiModelId(model.id);
}
