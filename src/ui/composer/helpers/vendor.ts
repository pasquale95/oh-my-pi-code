// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { IconType } from "@lobehub/icons";
import AlibabaCloud from "@lobehub/icons/es/AlibabaCloud/components/Color";
import Anthropic from "@lobehub/icons/es/Anthropic/components/Mono";
import Antigravity from "@lobehub/icons/es/Antigravity/components/Color";
import Arcee from "@lobehub/icons/es/Arcee/components/Color";
import Aws from "@lobehub/icons/es/Aws/components/Color";
import Azure from "@lobehub/icons/es/Azure/components/Color";
import Baseten from "@lobehub/icons/es/Baseten/components/Mono";
import Bedrock from "@lobehub/icons/es/Bedrock/components/Color";
import ByteDance from "@lobehub/icons/es/ByteDance/components/Color";
import Cerebras from "@lobehub/icons/es/Cerebras/components/Color";
import Claude from "@lobehub/icons/es/Claude/components/Color";
import Cohere from "@lobehub/icons/es/Cohere/components/Color";
import DeepSeek from "@lobehub/icons/es/DeepSeek/components/Color";
import Gemini from "@lobehub/icons/es/Gemini/components/Color";
import GithubCopilot from "@lobehub/icons/es/GithubCopilot/components/Mono";
import Google from "@lobehub/icons/es/Google/components/Color";
import Groq from "@lobehub/icons/es/Groq/components/Mono";
import IBM from "@lobehub/icons/es/IBM/components/Mono";
import Kimi from "@lobehub/icons/es/Kimi/components/Color";
import LMStudio from "@lobehub/icons/es/LmStudio/components/Mono";
import Meta from "@lobehub/icons/es/Meta/components/Color";
import Minimax from "@lobehub/icons/es/Minimax/components/Color";
import Mistral from "@lobehub/icons/es/Mistral/components/Color";
import Moonshot from "@lobehub/icons/es/Moonshot/components/Mono";
import Nova from "@lobehub/icons/es/Nova/components/Color";
import Nvidia from "@lobehub/icons/es/Nvidia/components/Color";
import Ollama from "@lobehub/icons/es/Ollama/components/Mono";
import OpenAI from "@lobehub/icons/es/OpenAI/components/Mono";
import OpenCode from "@lobehub/icons/es/OpenCode/components/Mono";
import OpenRouter from "@lobehub/icons/es/OpenRouter/components/Color";
import Qwen from "@lobehub/icons/es/Qwen/components/Color";
import Tencent from "@lobehub/icons/es/Tencent/components/Color";
import Together from "@lobehub/icons/es/Together/components/Color";
import Venice from "@lobehub/icons/es/Venice/components/Color";
import Vercel from "@lobehub/icons/es/Vercel/components/Mono";
import VertexAI from "@lobehub/icons/es/VertexAI/components/Color";
import XAI from "@lobehub/icons/es/XAI/components/Mono";
import XiaomiMiMo from "@lobehub/icons/es/XiaomiMiMo/components/Mono";
import ZAI from "@lobehub/icons/es/ZAI/components/Mono";
import Zhipu from "@lobehub/icons/es/Zhipu/components/Color";
import { asThinkingLevelSetting } from "../../../protocol/thinking";

/**
 * Vendor identity for a model, derived from what omp reports.
 *
 * A vendor carries the matching @lobehub/icons component (real brand
 * marks; the Mono variants fill `currentColor`, Color variants their
 * brand ramp — Mistral). The lookup uses the model name because omp's
 * catalog routes the same model through many providers ("enterprise-litellm"
 * serving Claude, Bedrock serving Claude, …) and the useful identity is
 * who made the model, not who bills for it. Nothing matched leaves a neutral
 * chip; it never guesses.
 * Order matters: the Claude product mark outranks the Anthropic company
 * mark, so `claude …` names get the logo users recognize.
 */
interface Vendor {
  /**
   * The icon component, rendered at pill size.
   */
  readonly mark: IconType;
  /**
   * Full vendor name, for the tooltip.
   */
  readonly name: string;
}

const VENDORS: readonly (Vendor & { readonly match: RegExp })[] = [
  { match: /claude|sonnet|opus|haiku/i, mark: Claude, name: "Claude" },
  { match: /nova/i, mark: Nova, name: "Nova" },
  { match: /amazon/i, mark: Aws, name: "AWS" },
  { match: /gpt|o[34]-|codex|openai/i, mark: OpenAI, name: "OpenAI" },
  { match: /gemini|gemma|google|vertex/i, mark: Gemini, name: "Google" },
  { match: /grok|xai/i, mark: XAI, name: "xAI" },
  { match: /llama|meta|muse/i, mark: Meta, name: "Meta" },
  { match: /minimax/i, mark: Minimax, name: "MiniMax" },
  { match: /mixtral|mistral|codestral|devstral|ministral/i, mark: Mistral, name: "Mistral" },
  { match: /deepseek/i, mark: DeepSeek, name: "DeepSeek" },
  { match: /qwen|alibaba/i, mark: Qwen, name: "Qwen" },
  { match: /kimi|moonshot/i, mark: Kimi, name: "Kimi" },
  { match: /glm|zhipu|z-ai/i, mark: ZAI, name: "Z.AI" },
  { match: /granite|ibm/i, mark: IBM, name: "IBM" },
  { match: /command|cohere/i, mark: Cohere, name: "Cohere" },
  { match: /nemotron|nvidia/i, mark: Nvidia, name: "NVIDIA" },
  { match: /seed|bytedance|doubao/i, mark: ByteDance, name: "ByteDance" },
  { match: /mimo/i, mark: XiaomiMiMo, name: "Xiaomi MiMo" },
  { match: /hy3|hunyuan/i, mark: Tencent, name: "Tencent" },
  { match: /trinity|arcee/i, mark: Arcee, name: "Arcee" },
];

/**
 * Resolves the vendor that made a model.
 *
 * @param modelName the model's display name, or its id
 * @returns the vendor, or undefined when nothing matches
 */
export function vendorOf(modelName: string | undefined): Vendor | undefined {
  return VENDORS.find((vendor) => vendor.match.test(modelName ?? ""));
}

/**
 * Identity for a PROVIDER — who bills for the model, as opposed to the
 * vendor table above (who made it). Keyed on provider-id substrings from
 * pi-catalog's hosts; order matters, so specific keys come first
 * ("opencode-go" must match before a hypothetical generic "open…",
 * "github-copilot" before "github", and "google-antigravity" before
 * "google"). Unmatched providers (chutes, zenmux,
 * kilo, umans, xiaomi, …) return undefined and callers fall back to the
 * neutral chip.
 */
const PROVIDERS: readonly (Vendor & { readonly key: string })[] = [
  { key: "ollama-cloud", mark: Ollama, name: "OLLAMA-CLOUD" },
  { key: "ollama", mark: Ollama, name: "Ollama" },
  { key: "lm-studio", mark: LMStudio, name: "LM Studio" },
  { key: "opencode", mark: OpenCode, name: "OpenCode" },
  { key: "openrouter", mark: OpenRouter, name: "OpenRouter" },
  { key: "github-copilot", mark: GithubCopilot, name: "GitHub Copilot" },
  { key: "vercel", mark: Vercel, name: "Vercel" },
  { key: "azure", mark: Azure, name: "Azure" },
  { key: "bedrock", mark: Bedrock, name: "Bedrock" },
  { key: "aws", mark: Aws, name: "AWS" },
  { key: "vertex", mark: VertexAI, name: "Vertex AI" },
  { key: "antigravity", mark: Antigravity, name: "Antigravity" },
  { key: "anthropic", mark: Anthropic, name: "Anthropic" },
  { key: "zhipu", mark: Zhipu, name: "Zhipu" },
  { key: "zai", mark: ZAI, name: "Z.ai" },
  { key: "kimi", mark: Kimi, name: "Kimi" },
  { key: "moonshot", mark: Moonshot, name: "Moonshot" },
  { key: "minimax", mark: Minimax, name: "MiniMax" },
  { key: "alibaba", mark: AlibabaCloud, name: "Alibaba Cloud" },
  { key: "qwen", mark: Qwen, name: "Qwen" },
  { key: "cerebras", mark: Cerebras, name: "Cerebras" },
  { key: "deepseek", mark: DeepSeek, name: "DeepSeek" },
  { key: "groq", mark: Groq, name: "Groq" },
  { key: "mistral", mark: Mistral, name: "Mistral" },
  { key: "together", mark: Together, name: "Together" },
  { key: "baseten", mark: Baseten, name: "Baseten" },
  { key: "nvidia", mark: Nvidia, name: "NVIDIA" },
  { key: "venice", mark: Venice, name: "Venice" },
  { key: "xai", mark: XAI, name: "xAI" },
  { key: "openai", mark: OpenAI, name: "OpenAI" },
  { key: "google", mark: Google, name: "Google" },
];

/**
 * Resolves the provider behind a provider id.
 *
 * @param provider the provider id omp reports, when known
 * @returns the provider identity, or undefined when nothing matches
 */
export function providerIconOf(provider: string | undefined): Vendor | undefined {
  if (!provider) {
    return undefined;
  }
  const lower = provider.toLowerCase();

  return PROVIDERS.find((p) => lower.includes(p.key));
}

/**
 * Shortens a model name to what fits a pill.
 *
 * omp's catalog names are procurement strings — "Enterprise Claude Sonnet
 * 5 (AWS via LiteLLM)" — and the part a user steers by is the family and
 * generation. Drops the parenthetical, the vendor word (the glyph already
 * says it), and any "Enterprise"-style prefix.
 *
 * @param name the model's full display name
 * @returns the short label
 */
export function shortModelName(name: string): string {
  return (
    name
      .replace(/\s*\([^)]*\)\s*$/, "")
      .replace(/\b(enterprise|preview|latest)\b/gi, "")
      .replace(/\b(anthropic|openai|google|claude|gemini)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim() || name
  );
}

/**
 * Splits the model selector omp reports for a subagent, `<provider>/<id>` with
 * an optional `:<thinking level>` suffix, into the parts the model chip shows.
 * Routing segments between the provider and the model are dropped, so
 * `litellm/aws/claude-opus-5-5:high` shows the `litellm` provider and the
 * `claude-opus-5-5` model. A colon that is not a thinking level stays part of
 * the model, as in `qwen3:32b`.
 *
 * @param selector the resolved model selector
 * @returns the provider when the selector names one, the catalog id after it, and the model
 */
export function splitModelSelector(selector: string): {
  provider: string | undefined;
  id: string;
  model: string;
} {
  // Drop a trailing thinking level; any other colon belongs to the model id.
  const colon = selector.lastIndexOf(":");
  const bare =
    colon > selector.lastIndexOf("/") && asThinkingLevelSetting(selector.slice(colon + 1))
      ? selector.slice(0, colon)
      : selector;

  // The first segment is the provider; the last one is the model itself.
  const segments = bare.split("/");

  return {
    provider: segments.length > 1 ? segments[0] : undefined,
    id: segments.length > 1 ? segments.slice(1).join("/") : bare,
    model: segments.at(-1) ?? bare,
  };
}
