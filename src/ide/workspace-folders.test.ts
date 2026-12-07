// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { WorkspaceFoldersAdapter } from "./workspace-folders";

test("local and virtual folders follow the scheme even when paths match", () => {
  // Arrange: a local folder and a virtual one at the same path.
  const folders = ["/repo", "/repo"];
  const mixed = new WorkspaceFoldersAdapter(
    () => folders,
    "/repo",
    () => [
      { path: "/repo", isLocal: true },
      { path: "/repo", isLocal: false },
    ],
  );
  const plain = new WorkspaceFoldersAdapter(() => folders, "/repo");

  // Act and assert: each kind keeps its own folder; without kinds every folder is local.
  expect(mixed.localFolders()).toEqual(["/repo"]);
  expect(mixed.virtualFolders()).toEqual(["/repo"]);
  expect(plain.localFolders()).toEqual(folders);
  expect(plain.virtualFolders()).toEqual([]);
});

test("selecting a folder omp recorded makes the working folder local", () => {
  // Arrange: a tab that starts in a virtual folder.
  const workspace = new WorkspaceFoldersAdapter(
    () => ["/remote"],
    "/remote",
    () => [{ path: "/remote", isLocal: false }],
    false,
  );

  // Act
  workspace.select("/repo");

  // Assert
  expect(workspace.isWorkingFolderLocal).toBe(true);
  expect(workspace.workingFolder).toBe("/repo");
});
