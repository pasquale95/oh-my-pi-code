// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { providerIconOf, shortModelName, splitModelSelector, vendorOf } from "./vendor";

describe("providerIconOf", () => {
  test("maps known provider ids to their brand", () => {
    expect(providerIconOf("anthropic")?.name).toBe("Anthropic");
    expect(providerIconOf("openrouter")?.name).toBe("OpenRouter");
    expect(providerIconOf("opencode-go")?.name).toBe("OpenCode");
    expect(providerIconOf("github-copilot")?.name).toBe("GitHub Copilot");
    expect(providerIconOf("zhipu-coding-plan")?.name).toBe("Zhipu");
    expect(providerIconOf("alibaba-coding-plan")?.name).toBe("Alibaba Cloud");
    expect(providerIconOf("ollama-cloud")?.name).toBe("OLLAMA-CLOUD");
    expect(providerIconOf("ollama")?.name).toBe("Ollama");
    expect(providerIconOf("lm-studio")?.name).toBe("LM Studio");
    expect(providerIconOf("google-antigravity")?.name).toBe("Antigravity");
    expect(providerIconOf("google")?.name).toBe("Google");
  });

  test("is case-insensitive on the provider id", () => {
    expect(providerIconOf("OpenAI")?.name).toBe("OpenAI");
  });

  test("unknown or missing providers return undefined", () => {
    expect(providerIconOf("xiaomi-token-plan")).toBeUndefined();
    expect(providerIconOf("zenmux")).toBeUndefined();
    expect(providerIconOf(undefined)).toBeUndefined();
  });
});

describe("vendorOf", () => {
  test("resolves a known model vendor", () => {
    expect(vendorOf("Claude Sonnet 5")?.name).toBe("Claude");
  });
  test("nemotron resolves to NVIDIA", () => {
    expect(vendorOf("Nemotron Ultra 253B")?.name).toBe("NVIDIA");
  });
  test("Xiaomi MiMo resolves to Xiaomi MiMo", () => {
    expect(vendorOf("MiMo 7B RL")?.name).toBe("Xiaomi MiMo");
  });
  test("hy3 resolves to Tencent", () => {
    expect(vendorOf("Hy3")?.name).toBe("Tencent");
  });
  test("muse resolves to Meta", () => {
    expect(vendorOf("Muse 3")?.name).toBe("Meta");
  });
  test("granite resolves to IBM and gemma to Google", () => {
    expect(vendorOf("Granite 4.0")?.name).toBe("IBM");
    expect(vendorOf("Gemma 3")?.name).toBe("Google");
  });
  test("seed resolves to ByteDance", () => {
    expect(vendorOf("Seed 1.6 Thinking")?.name).toBe("ByteDance");
  });
  test("trinity resolves to Arcee", () => {
    expect(vendorOf("Trinity Mini")?.name).toBe("Arcee");
  });
  test("nova and mixtral resolve to their vendors", () => {
    expect(vendorOf("Nova Premier")?.name).toBe("Nova");
    expect(vendorOf("Mixtral 8x7B")?.name).toBe("Mistral");
  });

  test("does not infer a model vendor from its provider id", () => {
    expect(vendorOf("DeepSeek V3.2")?.name).toBe("DeepSeek");
    expect(vendorOf("Cogito 2.1")).toBeUndefined();
  });
});

describe("shortModelName", () => {
  test("drops the parenthetical and vendor words", () => {
    expect(shortModelName("Claude Sonnet 5 (AWS via LiteLLM)")).toBe("Sonnet 5");
  });
});

describe("splitModelSelector", () => {
  test("separates the provider from the model and drops a thinking suffix", () => {
    expect(splitModelSelector("openai-codex/gpt-6-luna:medium")).toEqual({
      provider: "openai-codex",
      id: "gpt-6-luna",
      model: "gpt-6-luna",
    });
    expect(splitModelSelector("litellm/aws/claude-opus-5-5:high")).toEqual({
      provider: "litellm",
      id: "aws/claude-opus-5-5",
      model: "claude-opus-5-5",
    });
    expect(splitModelSelector("anthropic/claude-sonnet-5-5")).toEqual({
      provider: "anthropic",
      id: "claude-sonnet-5-5",
      model: "claude-sonnet-5-5",
    });
  });

  test("keeps a colon that is not a thinking level and a selector without a provider", () => {
    expect(splitModelSelector("ollama/qwen3:32b")).toEqual({
      provider: "ollama",
      id: "qwen3:32b",
      model: "qwen3:32b",
    });
    expect(splitModelSelector("gpt-6-luna")).toEqual({
      provider: undefined,
      id: "gpt-6-luna",
      model: "gpt-6-luna",
    });
  });
});
