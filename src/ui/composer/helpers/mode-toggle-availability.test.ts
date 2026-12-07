// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { isFastModeSupported } from "./mode-toggle-availability";

describe("isFastModeSupported", () => {
  test("no model selected is unsupported", () => {
    expect(isFastModeSupported(undefined)).toBe(false);
  });

  test("direct OpenAI models are supported", () => {
    expect(
      isFastModeSupported({ id: "gpt-5", provider: "openai", api: "openai-responses" } as never),
    ).toBe(true);
  });

  test("direct Anthropic models are supported via anthropic-messages api", () => {
    expect(
      isFastModeSupported({
        id: "claude-opus-4",
        provider: "anthropic",
        api: "anthropic-messages",
      } as never),
    ).toBe(true);
  });

  test("Claude on Bedrock is supported (api anthropic-messages, not provider anthropic)", () => {
    expect(
      isFastModeSupported({
        id: "claude-opus-4",
        provider: "amazon-bedrock",
        api: "anthropic-messages",
      } as never),
    ).toBe(true);
  });

  test("direct Google models are supported", () => {
    expect(
      isFastModeSupported({
        id: "gemini-2.5-pro",
        provider: "google",
        api: "google-generative-ai",
      } as never),
    ).toBe(true);
  });

  test("Fireworks is excluded even for an OpenAI-shaped model id", () => {
    expect(
      isFastModeSupported({
        id: "gpt-oss-120b",
        provider: "fireworks",
        api: "openai-completions",
      } as never),
    ).toBe(false);
  });

  test("GitHub Copilot proxying an OpenAI model id is excluded", () => {
    expect(
      isFastModeSupported({
        id: "gpt-4.1",
        provider: "github-copilot",
        api: "openai-responses",
      } as never),
    ).toBe(false);
  });

  test("OpenRouter classifies by id namespace", () => {
    expect(
      isFastModeSupported({
        id: "anthropic/claude-opus-4",
        provider: "openrouter",
        api: "openai-responses",
      } as never),
    ).toBe(true);
    expect(
      isFastModeSupported({
        id: "mistralai/mixtral-8x7b",
        provider: "openrouter",
        api: "openai-responses",
      } as never),
    ).toBe(false);
  });

  test("a model with no service-tier control is unsupported", () => {
    expect(
      isFastModeSupported({
        id: "deepseek-v3",
        provider: "deepseek",
        api: "openai-completions",
      } as never),
    ).toBe(false);
  });
});
