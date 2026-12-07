// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { model } from "../../../../test/fixtures/webview";
import { groupModelsByProvider } from "./group-models";

describe("groupModelsByProvider", () => {
  test("groups ranked matches by provider while preserving search order", () => {
    const first = model("one", "Foo One", "zeta");
    const second = model("two", "Foo Two", "alpha");

    const groups = groupModelsByProvider([first, second], "foo");

    expect(groups.map((group) => group.provider)).toEqual(["zeta", "alpha"]);
    expect(groups[0]?.models).toEqual([first]);
    expect(groups[1]?.models).toEqual([second]);
  });

  test("keeps every provider's ranked order when interleaved across providers", () => {
    const zetaFirst = model("z1", "Foo A", "zeta");
    const alphaFirst = model("a1", "Foo B", "alpha");
    const zetaSecond = model("z2", "Foo C", "zeta");

    const groups = groupModelsByProvider([zetaFirst, alphaFirst, zetaSecond], "foo");

    expect(groups.map((group) => group.provider)).toEqual(["zeta", "alpha"]);
    expect(groups[0]?.models).toEqual([zetaFirst, zetaSecond]);
    expect(groups[1]?.models).toEqual([alphaFirst]);
  });

  test("returns an empty group list when nothing matches", () => {
    expect(groupModelsByProvider([model("one", "Foo", "zeta")], "nomatch")).toEqual([]);
  });

  test("returns the whole catalog unchanged for an empty query", () => {
    const target = model("one", "Foo", "zeta");

    const groups = groupModelsByProvider([target], "");

    expect(groups).toEqual([{ provider: "zeta", models: [target] }]);
  });
});
