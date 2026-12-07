// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { displayPath } from "./display-path";

describe("displayPath", () => {
  test("qualifies files from distinct workspace roots", () => {
    const workspaceFolders = ["/repos/api", "/repos/web"];

    expect(displayPath("/repos/api/src/config.ts", workspaceFolders)).toBe("api/src/config.ts");
    expect(displayPath("/repos/web/src/config.ts", workspaceFolders)).toBe("web/src/config.ts");
  });

  test("keeps absolute paths when workspace roots share a name", () => {
    const workspaceFolders = ["/work/client", "/personal/client", "/repos/api"];

    expect(displayPath("/work/client/src/config.ts", workspaceFolders)).toBe(
      "/work/client/src/config.ts",
    );
    expect(
      displayPath("C:\\personal\\client\\a.ts", ["C:\\work\\client", "C:\\personal\\client"]),
    ).toBe("C:/personal/client/a.ts");
    expect(displayPath("/repos/api/src/config.ts", workspaceFolders)).toBe("api/src/config.ts");
  });

  test("keeps paths relative under one workspace root", () => {
    expect(displayPath("/repos/api/src/index.ts", ["/repos/api"])).toBe("src/index.ts");
  });

  test("uses the longest containing workspace root", () => {
    expect(
      displayPath("/repos/monorepo/packages/api/src/config.ts", [
        "/repos/monorepo",
        "/repos/monorepo/packages/api",
      ]),
    ).toBe("api/src/config.ts");
  });

  test("normalizes Windows separators while matching workspace roots", () => {
    expect(
      displayPath("C:\\repos\\api\\src\\config.ts", ["C:\\repos\\api", "C:\\repos\\web"]),
    ).toBe("api/src/config.ts");
  });

  test("does not assign unknown absolute paths to a workspace root", () => {
    expect(displayPath("/tmp/config.ts", ["/repos/api", "/repos/web"])).toBe("config.ts");
  });
});
