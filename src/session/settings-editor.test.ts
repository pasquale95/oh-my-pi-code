// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import type { SettingSource } from "../protocol/settings-page";
import { SettingsEditor } from "./settings-editor";
import { SettingsRegistry } from "./settings-registry-runtime";

/** An editor over an in-memory store that records every write. */
function setup(stored: Record<string, unknown> = {}, sources: Record<string, SettingSource> = {}) {
  const writes: [string, unknown][] = [];
  const settings = new SettingsRegistry({
    read: <T>(key: string) => stored[key] as T | undefined,
    // Only the workspace level is modelled: stored values under a "workspace:" prefix.
    readLevels: <T>(key: string) => ({
      folderValues: [],
      workspaceValue: stored[`workspace:${key}`] as T | undefined,
    }),
    onChange: () => ({ dispose() {} }),
  });
  const editor = new SettingsEditor(settings, {
    source: (key) => sources[key] ?? "default",
    write: async (key, value) => {
      writes.push([key, value]);
    },
  });

  return { editor, writes };
}

test("lists each setting with its value in effect and where it comes from", () => {
  // One value comes from the workspace, one from the user, the rest are defaults.
  const { editor } = setup(
    { "omp.autoStart": false, "omp.transcript.density": "compact" },
    { "omp.autoStart": "workspace", "omp.transcript.density": "user" },
  );
  const entries = Object.fromEntries(editor.entries().map((entry) => [entry.name, entry]));

  // The page gets the value, its origin, and the registry's presentation of each setting.
  expect(entries.autoStart).toMatchObject({
    value: false,
    isModified: true,
    isWorkspaceValue: true,
    page: "General",
    pageLabel: "General",
    group: "launch",
    groupLabel: "CLI launch",
    applies: "window",
  });
  expect(entries.transcriptDensity).toMatchObject({
    value: "compact",
    isModified: true,
    isWorkspaceValue: false,
    options: ["comfortable", "compact"],
  });
  expect(entries.mentionsMaxResults).toMatchObject({ value: 500, isModified: false });
});

test("lists the subagent sort choices and their default", () => {
  const { editor } = setup();
  const entry = editor.entries().find((entry) => entry.name === "subagentSortOrder");

  expect(entry).toMatchObject({
    value: "default",
    page: "Chat",
    group: "subagents",
    groupLabel: "Subagents",
    title: "Subagent sort order",
    options: ["default", "newestFirst", "oldestFirst", "alphabetical"],
    applies: "immediate",
  });
});

test("greys out the preview settings whose collapse switch is off", () => {
  const disabled = (stored: Record<string, unknown>) =>
    Object.fromEntries(
      setup(stored)
        .editor.entries()
        .map((entry) => [entry.name, entry.disabled]),
    );

  // With collapsing on by default, every preview setting is editable.
  expect(disabled({})).toMatchObject({
    transcriptToolInputPreviewLines: false,
    transcriptToolOutputPreviewLines: false,
    transcriptAutoExpandToolOutput: false,
  });

  // Turning off output collapsing greys out only the settings that depend on it.
  expect(disabled({ "omp.transcript.collapseToolOutput": false })).toMatchObject({
    transcriptCollapseToolOutput: false,
    transcriptToolInputPreviewLines: false,
    transcriptToolOutputPreviewLines: true,
    transcriptAutoExpandToolOutput: true,
  });
});

test("stores a value that fits its setting under the setting's key", async () => {
  const { editor, writes } = setup();

  expect(await editor.set("transcriptDensity", "compact")).toBe(true);
  expect(await editor.set("additionalArgs", ["--flag"])).toBe(true);
  expect(await editor.set("mentionsMaxResults", 50)).toBe(true);
  expect(writes).toEqual([
    ["omp.transcript.density", "compact"],
    ["omp.additionalArgs", ["--flag"]],
    ["omp.mentions.maxResults", 50],
  ]);
});

test("stores a valid subagent sort order under its settings key", async () => {
  // The editor writes only the declared setting key and an allowed mode.
  const { editor, writes } = setup();

  expect(await editor.set("subagentSortOrder", "oldestFirst")).toBe(true);
  expect(writes).toEqual([["omp.subagents.sortOrder", "oldestFirst"]]);
});

test("removes the stored value when asked to return to the default", async () => {
  const { editor, writes } = setup();

  expect(await editor.set("cliPath", undefined)).toBe(true);
  expect(writes).toEqual([["omp.cliPath", undefined]]);
});

test.each([
  ["unknown", true],
  ["constructor", true],
  ["omp.autoStart", true],
  ["autoStart", "yes"],
  ["subagentSortOrder", "spacious"],
  ["transcriptDensity", "spacious"],
  ["mentionsMaxResults", 0],
  ["mentionsMaxResults", 2.5],
  ["mentionsMaxResults", "50"],
  ["additionalArgs", ["--flag", 1]],
  ["additionalArgs", "--flag"],
  ["cliPath", null],
])("refuses %p set to %p without storing anything", async (name, value) => {
  const { editor, writes } = setup();

  expect(await editor.set(name, value)).toBe(false);
  expect(writes).toEqual([]);
});

test("shows a workspace-only setting's workspace value, empty when unset", () => {
  // The user's own value is not shown for a setting the page keeps at the workspace level.
  const entry = (stored: Record<string, unknown>) =>
    setup(stored)
      .editor.entries()
      .find((e) => e.name === "containerProjectMounts");

  expect(entry({ "omp.container.projectMounts": ["/user"] })?.value).toEqual([]);
  expect(entry({ "workspace:omp.container.projectMounts": ["/w:rw"] })?.value).toEqual(["/w:rw"]);
});
