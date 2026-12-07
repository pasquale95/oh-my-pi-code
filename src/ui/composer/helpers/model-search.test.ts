// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { model } from "../../../../test/fixtures/webview";
import { searchModels } from "./model-search";

describe("searchModels", () => {
  test("requires every term to match a field in the same model in either order", () => {
    // Different providers and model families must not satisfy each other's terms.
    const target = model("claude-opus-4-5", "Claude Opus 4.5", "anthropic");
    const sibling = model("claude-sonnet-4-5", "Claude Sonnet 4.5", "anthropic");
    const otherProvider = model("anthropic/claude-opus-4-5", "Claude Opus 4.5", "openrouter");
    const catalog = [sibling, otherProvider, target];

    // Separate terms can cross fields, but a single term cannot.
    expect(searchModels(catalog, "anthropic opus")).toEqual([target, otherProvider]);
    expect(searchModels(catalog, "opus anthropic")).toEqual([target, otherProvider]);
    expect(searchModels(catalog, "opus openrouter")).toEqual([otherProvider]);
    expect(searchModels([sibling, target], "anthropicopus")).toEqual([]);
    expect(searchModels(catalog, "opus missing")).toEqual([]);
  });

  test("does not combine a model name and ID to match", () => {
    const splitIdentity = model("beta", "alpha");

    expect(searchModels([splitIdentity], "alphabeta")).toEqual([]);
  });

  test("matches model names and ID aliases without their separators", () => {
    // Name-only and ID-only matches exercise both searchable identity fields.
    const named = model("primary", "GPT Sol 6.1");
    const alias = model("gpt-sol-6.1", "Sol 6.1");
    const unrelated = model("gpt-slow-6.1", "GPT Slow 6.1");
    const catalog = [named, alias, unrelated];

    // Separators can be omitted or replaced, but letters cannot be skipped.
    expect(searchModels(catalog, "gptsol")).toEqual([named, alias]);
    expect(searchModels(catalog, "GPT_SOL")).toEqual([named, alias]);
    expect(searchModels(catalog, "gpt-sol:6.1")).toEqual([named, alias]);
    expect(searchModels(catalog, "gptsol61")).toEqual([named, alias]);
  });

  test("ignores provider separators without combining fields", () => {
    // The provider and model remain separate even after removing separators.
    const target = model("primary", "GPT Sol", "openai-codex");

    // Explicit terms can combine a provider search with a model search.
    expect(searchModels([target], "openaicodex gptsol")).toEqual([target]);
    expect(searchModels([target], "gptsol openai_codex")).toEqual([target]);
    expect(searchModels([target], "openaicodexgptsol")).toEqual([]);
  });

  test("does not turn separator-only queries into matches for every model", () => {
    // Ignored characters do not form a searchable term by themselves.
    const target = model("primary", "GPT Sol");

    // A real term still filters when surrounded by standalone separators.
    expect(searchModels([target], "-_./")).toEqual([]);
    expect(searchModels([target], "- gptsol /")).toEqual([target]);
  });

  test("normalizes whitespace-only and repeated-space queries", () => {
    const target = model("gpt-sol-6.1", "GPT Sol 6.1", "litellm");

    expect(searchModels([target], "   ")).toEqual([target]);
    expect(searchModels([target], "litellm   gpt")).toEqual([target]);
  });

  test("ranks exact, prefix, and substring matches while keeping ties stable", () => {
    // Catalog order breaks ties between equally relevant matches.
    const exact = model("exact", "foo");
    const prefix = model("prefix", "foobar");
    const substring = model("substring", "xfoo");
    const substringTie = model("substring-tie", "yfoo");

    // Strong matches come first without changing equal-quality order.
    expect(searchModels([substringTie, substring, prefix, exact], "foo")).toEqual([
      exact,
      prefix,
      substringTie,
      substring,
    ]);
  });

  test("excludes Sonnet and unrelated OpenRouter models from an Opus search", () => {
    // These entries used to match scattered letters within and across fields.
    const opus = model("claude-opus-4-5", "Claude Opus 4.5", "anthropic");
    const sonnet = model("claude-sonnet-4-5", "Claude Sonnet 4.5", "anthropic");
    const qwen = model("qwen/qwen3-coder-plus", "Qwen3-Coder-Plus", "openrouter");
    const seed = model("bytedance-seed/seed-1.6", "Seed 1.6", "openrouter");

    // Case does not change the literal model-family filter.
    expect(searchModels([sonnet, qwen, seed, opus], "OpUs")).toEqual([opus]);
  });

  test("excludes Ling models from a Sonnet search", () => {
    // The Ling ID and provider together contain a scattered Sonnet subsequence.
    const sonnet = model("anthropic/claude-sonnet-4-5", "Claude Sonnet 4.5", "openrouter");
    const ling = model("inclusionai/ling-2.6-1t", "Ling-2.6-1T", "openrouter");

    // Only the actual model-family match remains visible.
    expect(searchModels([ling, sonnet], "sonnet")).toEqual([sonnet]);
  });

  test.each([
    ["name", model("primary", "GPT Sol 6.1")],
    ["ID", model("gpt-sol-6.1", "Primary")],
    ["provider", model("primary", "Primary", "gpt-sol")],
  ])("matches reordered whole words within the %s field", (_field, target) => {
    // One query term can join whole words from a single field in another order.
    expect(searchModels([target], "solgpt")).toEqual([target]);
    expect(searchModels([target], "sol-gpt")).toEqual([target]);
  });

  test("ranks ordered matches before reordered matches in either query direction", () => {
    // Put the weaker match first so catalog order cannot hide a ranking error.
    const forward = model("forward", "GPT Sol 6.1");
    const reverse = model("reverse", "Sol GPT 6.1");

    // The same catalog changes relevance when the query order changes.
    expect(searchModels([reverse, forward], "gptsol")).toEqual([forward, reverse]);
    expect(searchModels([forward, reverse], "solgpt")).toEqual([reverse, forward]);
  });

  test("keeps ordered matches first when another query term has a stronger field match", () => {
    // An exact provider must not outweigh a reordered model match.
    const reordered = model("reverse", "GPT Sol", "pro");
    const ordered = model("forward", "Sol GPT 6.1", "other-pro");

    // Every ordered term ranks ahead of any reordered term.
    expect(searchModels([reordered, ordered], "solgpt pro")).toEqual([ordered, reordered]);
  });

  test("does not reorder letters or combine fields", () => {
    // Only complete words present within one field can supply a reordered match.
    const target = model("primary", "GPT Sol", "other");
    const split = model("gpt", "Sol", "other");

    // Reordered whole words match; arbitrary letter bags, partial words, and split fields do not.
    expect(searchModels([target], "solgpt")).toEqual([target]);
    expect(searchModels([target], "losgpt")).toEqual([]);
    expect(searchModels([target], "solgp")).toEqual([]);
    expect(searchModels([split], "solgpt")).toEqual([]);
  });

  test("tries alternative word boundaries", () => {
    // An ambiguous prefix must not stop another split of the term from matching.
    const ambiguous = model("primary", "A AB C");

    expect(searchModels([ambiguous], "abac")).toEqual([ambiguous]);
  });

  test("ranks an exact provider before a model-name prefix and preserves model references", () => {
    const namePrefix = model("name-prefix", "prologue", "other");
    const providerExact = model("provider-exact", "unrelated", "pro");

    const results = searchModels([namePrefix, providerExact], "pro");

    expect(results).toEqual([providerExact, namePrefix]);
    expect(results[0]).toBe(providerExact);
  });
});
