// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { afterEach, expect, test } from "bun:test";
import { rolePresentation } from "./model-roles";

// Every case installs a pseudo bundle and drops it again, so the rest of the file reads English.
afterEach(() => {
  l10n.config({ contents: {} });
});

test("a built-in role and a custom one are named in the display language", () => {
  // The bundle arrives after this module was imported, so the labels must be built per call.
  l10n.config({
    contents: {
      Thinking: "Ragionamento",
      "A stronger model for hard reasoning.": "Un modello più potente per ragionamenti complessi.",
      "The model omp maps to the {0} role.": "Il modello che omp usa per il ruolo {0}.",
    },
  });

  expect(rolePresentation("slow")).toEqual({
    name: "Ragionamento",
    description: "Un modello più potente per ragionamenti complessi.",
    builtIn: true,
  });
  // A role omp does not list keeps its id, which is never translated.
  expect(rolePresentation("custom")).toEqual({
    name: "custom",
    description: "Il modello che omp usa per il ruolo custom.",
    builtIn: false,
  });
});
