// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { resolveIconName } from "./file-icon";

const MANIFEST = {
  fileNames: {
    "package.json": "npm",
    dockerfile: "docker",
    ".gitignore": "git",
  },
  fileExtensions: {
    "test.ts": "test",
    ts: "typescript",
    md: "markdown",
  },
  file: "file",
};

describe("resolveIconName", () => {
  test("maps by extension", () => {
    expect(resolveIconName(MANIFEST, "src/app.ts")).toBe("typescript");
    expect(resolveIconName(MANIFEST, "README.md")).toBe("markdown");
  });

  test("basename rules beat extensions", () => {
    expect(resolveIconName(MANIFEST, "pkg/package.json")).toBe("npm");
    expect(resolveIconName(MANIFEST, ".gitignore")).toBe("git");
  });

  test("basename rules match the whole name, not a prefix", () => {
    expect(resolveIconName(MANIFEST, "Dockerfile.dev")).toBe("file");
  });

  test("lookup is case-insensitive on the basename", () => {
    expect(resolveIconName(MANIFEST, ".GITIGNORE")).toBe("git");
  });

  test("multi-dot extensions are tried before the last one", () => {
    expect(resolveIconName(MANIFEST, "src/app.test.ts")).toBe("test");
  });

  test("unknown paths fall back to the generic file icon", () => {
    expect(resolveIconName(MANIFEST, "weird.qqq")).toBe("file");
    expect(resolveIconName(MANIFEST, "Makefile")).toBe("file");
  });

  test("an unloaded manifest degrades to the generic icon", () => {
    expect(resolveIconName(undefined, "src/app.ts")).toBe("file");
  });
});
