// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { afterEach, expect, test } from "bun:test";
import { levelLabel } from "./ThinkingPopover";

// Every case installs a pseudo bundle and drops it again, so the rest of the file reads English.
afterEach(() => {
  l10n.config({ contents: {} });
});

test("a known level reads in the display language, auto included", () => {
  // The bundle arrives after this module was imported, so the labels must be read per call.
  l10n.config({ contents: { Auto: "Automatico", "Extra High": "Molto alta" } });

  expect(levelLabel("auto")).toBe("Automatico");
  expect(levelLabel("xhigh")).toBe("Molto alta");
  expect(levelLabel("off")).toBe("Off");
});

test("a level this extension does not know keeps its wire value", () => {
  // Never another level's label: a new effort omp adds must not read as Auto.
  expect(levelLabel("turbo")).toBe("turbo");
});
