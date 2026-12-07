// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { VscodeSettingsStoreAdapter } from "./settings-store";
import { WorkspaceFoldersAdapter } from "./workspace-folders";

/** A workspace tracker rooted at `root`, standing in for the editor's folders. */
function workspaceAt(root: string): WorkspaceFoldersAdapter {
  return new WorkspaceFoldersAdapter(() => [root], root);
}

test("reads prefixed and unprefixed settings and applies registry defaults", () => {
  // Mimic VS Code's section-scoped configuration values and defaults.
  const values: Record<string, unknown> = {
    "transcript.density": "compact",
    cliPath: "/usr/bin/omp",
  };
  const store = new VscodeSettingsStoreAdapter(
    {
      Uri: { file: (path: string) => ({ fsPath: path }) },
      workspace: {
        getConfiguration: (section: string, _resource?: unknown) => ({
          get: (key: string, fallback: unknown) =>
            section === "omp" ? (values[key] ?? fallback) : undefined,
        }),
      },
    } as never,
    workspaceAt("/workspace"),
  );

  expect(store.read<string>("omp.transcript.density")).toBe("compact");
  expect(store.read<string>("cliPath")).toBe("/usr/bin/omp");
  expect(store.read<boolean>("omp.autoStart")).toBe(true);
  expect(store.read<unknown>("omp.unknown")).toBeUndefined();
});

test("stores a change at the level whose value is in effect", async () => {
  // Each setting has a workspace value; only the resource-scoped one honours it.
  const inspected: Record<string, object> = {
    autoStart: { globalValue: true, workspaceValue: false },
    cliPath: { workspaceValue: "/ignored" },
    "notifications.enabled": { globalValue: false },
  };
  const updates: unknown[][] = [];
  const store = new VscodeSettingsStoreAdapter(
    {
      Uri: { file: (path: string) => ({ fsPath: path }) },
      ConfigurationTarget: { Global: "user", Workspace: "workspace", WorkspaceFolder: "folder" },
      workspace: {
        getConfiguration: () => ({
          inspect: (key: string) => inspected[key],
          update: async (...args: unknown[]) => {
            updates.push(args);
          },
        }),
      },
    } as never,
    workspaceAt("/workspace"),
  );

  // The page is told where each value comes from.
  expect(store.source("omp.autoStart")).toBe("workspace");
  expect(store.source("omp.cliPath")).toBe("default");
  expect(store.source("omp.notifications.enabled")).toBe("user");

  // A write lands where it changes the value in effect; a reset removes it there.
  await store.write("omp.autoStart", true);
  await store.write("omp.cliPath", "/usr/bin/omp");
  await store.write("omp.notifications.enabled", undefined);
  expect(updates).toEqual([
    ["autoStart", true, "workspace"],
    ["cliPath", "/usr/bin/omp", "user"],
    ["notifications.enabled", undefined, "user"],
  ]);

  // A folder value wins over the workspace value.
  inspected.autoStart = { workspaceValue: false, workspaceFolderValue: true };
  await store.write("omp.autoStart", false);
  expect(updates.at(-1)).toEqual(["autoStart", false, "folder"]);
});

test("notifies only registered settings affected by a configuration event", () => {
  // Capture the VS Code event listener and send it a scoped configuration change.
  let onChange: ((event: { affectsConfiguration(key: string): boolean }) => void) | undefined;
  const store = new VscodeSettingsStoreAdapter(
    {
      Uri: { file: (path: string) => ({ fsPath: path }) },
      workspace: {
        getConfiguration: () => ({ get: () => undefined }),
        onDidChangeConfiguration: (listener: typeof onChange) => {
          onChange = listener;
          return {
            dispose: () => {
              onChange = undefined;
            },
          };
        },
      },
    } as never,
    workspaceAt("/workspace"),
  );
  const changed: string[] = [];
  const subscription = store.onChange((key) => changed.push(key));
  onChange?.({
    affectsConfiguration: (key) => key === "omp.transcript.density" || key === "other.setting",
  });
  expect(changed).toEqual(["omp.transcript.density"]);

  // Disposing the subscription stops future configuration notifications.
  subscription.dispose();
  onChange?.({ affectsConfiguration: () => true });
  expect(changed).toEqual(["omp.transcript.density"]);
});

test("reads a setting at every level, with a folder's own value only for an open folder", () => {
  // Folder values come from the configuration scoped to each folder.
  const folderValues: Record<string, string[]> = {
    "/a": ["x"],
    "/closed": ["y"],
    "/a/child": ["z"],
  };
  const store = new VscodeSettingsStoreAdapter(
    {
      Uri: { file: (path: string) => ({ fsPath: path }) },
      workspace: {
        getWorkspaceFolder: (uri: { fsPath: string }) =>
          // A child of an open folder resolves to that folder, as in VS Code.
          uri.fsPath === "/closed"
            ? undefined
            : { uri: { fsPath: uri.fsPath === "/a/child" ? "/a" : uri.fsPath } },
        getConfiguration: (_section: string, uri: { fsPath: string }) => ({
          inspect: () => ({
            globalValue: ["u"],
            workspaceValue: ["w"],
            workspaceFolderValue: folderValues[uri.fsPath],
          }),
        }),
      },
    } as never,
    workspaceAt("/workspace"),
  );

  expect(
    store.readLevels<string[]>("omp.container.projectMounts", ["/a", "/b", "/closed", "/a/child"]),
  ).toEqual({
    folderValues: [["x"], undefined, undefined, undefined],
    workspaceValue: ["w"],
    userValue: ["u"],
  });
});

test("a workspace-only setting reports and writes the workspace level", async () => {
  // A user value alone does not count, and a folder value never wins.
  const inspected: Record<string, object> = {
    "container.projectMounts": { globalValue: ["u"], workspaceFolderValue: ["f"] },
  };
  const updates: unknown[][] = [];
  const store = new VscodeSettingsStoreAdapter(
    {
      Uri: { file: (path: string) => ({ fsPath: path }) },
      ConfigurationTarget: { Global: "user", Workspace: "workspace", WorkspaceFolder: "folder" },
      workspace: {
        getConfiguration: () => ({
          inspect: (key: string) => inspected[key],
          update: async (...args: unknown[]) => {
            updates.push(args);
          },
        }),
      },
    } as never,
    workspaceAt("/workspace"),
  );

  expect(store.source("omp.container.projectMounts")).toBe("default");
  await store.write("omp.container.projectMounts", ["a"]);
  expect(updates).toEqual([["container.projectMounts", ["a"], "workspace"]]);

  inspected["container.projectMounts"] = { workspaceValue: ["w"] };
  expect(store.source("omp.container.projectMounts")).toBe("workspace");
});
