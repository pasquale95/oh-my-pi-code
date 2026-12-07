// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { ComposerAttachments } from "./ComposerAttachments";

describe("ComposerAttachments", () => {
  test("attaches the active file and removes explicit attachments", () => {
    const attached: string[] = [];
    const removed: string[] = [];
    render(
      <ComposerAttachments
        activeFile="src/current.ts"
        isActiveTabAttachable
        attachedPaths={["src/kept.ts"]}
        images={[]}
        onAttach={(path) => attached.push(path)}
        onRemoveFile={(path) => removed.push(path)}
        onRemoveImage={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Attach src/current.ts" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove src/kept.ts" }));

    expect(attached).toEqual(["src/current.ts"]);
    expect(removed).toEqual(["src/kept.ts"]);
  });

  test("does not offer an attached active file as a second candidate", () => {
    render(
      <ComposerAttachments
        activeFile="src/current.ts"
        isActiveTabAttachable
        attachedPaths={["src/current.ts"]}
        images={[]}
        onAttach={() => {}}
        onRemoveFile={() => {}}
        onRemoveImage={() => {}}
      />,
    );

    expect(screen.queryByRole("button", { name: "Attach src/current.ts" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove src/current.ts" })).toBeTruthy();
  });

  test("qualifies attachments from distinct workspace roots while preserving their exact paths", () => {
    render(
      <ComposerAttachments
        isActiveTabAttachable
        workspaceFolders={["/repo-a", "/repo-b"]}
        attachedPaths={["/repo-a/src/config.ts", "/repo-b/src/config.ts"]}
        images={[]}
        onAttach={() => {}}
        onRemoveFile={() => {}}
        onRemoveImage={() => {}}
      />,
    );

    expect(screen.getByText("repo-a/src/config.ts")).toBeTruthy();
    expect(screen.getByText("repo-b/src/config.ts")).toBeTruthy();
    expect(screen.getByTitle("/repo-a/src/config.ts")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove /repo-b/src/config.ts" })).toBeTruthy();
  });

  test("removes the selected image without opening its viewer", () => {
    const removed: number[] = [];
    render(
      <ComposerAttachments
        isActiveTabAttachable={false}
        attachedPaths={[]}
        images={[{ type: "image", mimeType: "image/png", data: "aW1hZ2U=" }]}
        onAttach={() => {}}
        onRemoveFile={() => {}}
        onRemoveImage={(index) => removed.push(index)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove image 1" }));

    expect(removed).toEqual([0]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
