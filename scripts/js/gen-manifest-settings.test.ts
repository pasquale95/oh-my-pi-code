// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { renderCatalog, renderNls, renderProperties } from "./gen-manifest-settings.mjs";

const path = {
  key: "omp.cliPath",
  type: "string",
  default: "",
  scope: "application",
  description: "Path to the omp CLI.",
};
const density = {
  key: "omp.transcript.density",
  type: "string",
  default: "comfortable",
  scope: "application",
  description: "Vertical spacing.",
  enum: ["comfortable", "compact"],
};

describe("manifest settings", () => {
  test("gives each setting its own description placeholder", () => {
    expect(renderProperties([path, density])).toEqual({
      "omp.cliPath": {
        type: "string",
        default: "",
        description: "%setting.omp.cliPath.description%",
        scope: "application",
      },
      "omp.transcript.density": {
        type: "string",
        default: "comfortable",
        description: "%setting.omp.transcript.density.description%",
        scope: "application",
        enum: ["comfortable", "compact"],
      },
    });
  });

  test("keeps an array setting's item type", () => {
    const args = { ...path, key: "omp.additionalArgs", type: "array", default: [] };
    expect(renderProperties([args])["omp.additionalArgs"]).toEqual({
      type: "array",
      default: [],
      description: "%setting.omp.additionalArgs.description%",
      scope: "application",
      items: { type: "string" },
    });
  });

  test("gives each setting its own catalog entry", () => {
    expect(renderNls([path, density])).toEqual({
      "setting.omp.cliPath.description": "Path to the omp CLI.",
      "setting.omp.transcript.density.description": "Vertical spacing.",
    });
  });

  test("merges into an existing catalog, dropping stale settings", () => {
    const existing = {
      "setting.omp.cliPath.description": "Outdated text.",
      "setting.omp.gone.description": "Removed setting.",
      "command.omp.x.title": "Do the thing",
    };
    const text = renderCatalog(existing, [path]);
    expect(JSON.parse(text)).toEqual({
      "command.omp.x.title": "Do the thing",
      "setting.omp.cliPath.description": "Path to the omp CLI.",
    });
    expect(Object.keys(JSON.parse(text))).toEqual([
      "command.omp.x.title",
      "setting.omp.cliPath.description",
    ]);
    expect(text.endsWith("}\n")).toBe(true);
  });
});
