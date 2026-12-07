// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { toolIntent, toolPresentation } from "./tool-presentation";

describe("toolPresentation", () => {
  test.each([
    ["skill://ponytail", "ponytail"],
    ["skill://ponytail/references/guide.md", "ponytail"],
    ["skill://ponytail/references/guide.md:1-20", "ponytail"],
    ["C:\\skills\\ponytail\\SKILL.md:1-20", "ponytail"],
  ])("recognizes %s as the %s skill", (path, skillName) => {
    // Skill URIs and selected Windows files use the folded Markdown presentation.
    const presentation = toolPresentation("read", { path }, false);

    // The specialized heading preserves the owning skill name.
    expect(presentation).toEqual({
      displayName: "Skill",
      skillName,
      defaultOpen: false,
      markdownOutput: true,
    });
  });

  test("leaves ordinary reads and waits on their existing presentation", () => {
    // Paths outside a skill retain a normal native tool card.
    expect(toolPresentation("read", { path: "docs/SKILL.md.backup" }, false)).toEqual({
      displayName: "read",
      skillName: undefined,
      defaultOpen: true,
      markdownOutput: false,
    });

    // Other tools may read the same path without becoming a specialized skill card.
    expect(toolPresentation("bash", { path: "skill://ponytail" }, false).displayName).toBe("bash");

    // Wait's error disclosure remains open while a successful wait stays folded.
    expect(toolPresentation("wait", {}, true).defaultOpen).toBe(true);
    expect(toolPresentation("wait", {}, false).defaultOpen).toBe(false);
  });

  test("prefers eval titles and trims shared intents", () => {
    // Eval uses title while the other transcript tools use i.
    expect(toolIntent({ title: "  Run check  ", i: "Ignored" }, "eval")).toBe("Run check");
    expect(toolIntent({ i: "  Read component  " }, "read")).toBe("Read component");

    // Non-string intent values do not become visible labels.
    expect(toolIntent({ i: 42 }, "read")).toBe("");
  });
});
