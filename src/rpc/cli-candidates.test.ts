// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import path from "node:path";
import { candidatesFor, isOlderVersion, parseVersion } from "./cli-candidates";

describe("candidatesFor", () => {
  test("omits the setting candidate when cliPathSetting is empty", () => {
    const candidates = candidatesFor({ cliPathSetting: "", homedir: "/home/x", platform: "linux" });
    expect(candidates[0]?.source).toBe("path");
  });

  test("uses only the setting candidate when provided", () => {
    const candidates = candidatesFor({
      cliPathSetting: "/custom/omp",
      homedir: "/home/x",
      platform: "linux",
    });
    expect(candidates).toEqual([{ command: "/custom/omp", args: [], source: "setting" }]);
  });

  test("expands a leading ~ to the home directory", () => {
    const candidates = candidatesFor({
      cliPathSetting: "~/bin/omp",
      homedir: "/home/x",
      platform: "linux",
    });
    expect(candidates[0]?.command).toBe("/home/x/bin/omp");
  });

  test("keeps $ characters in the home directory when expanding ~", () => {
    const candidates = candidatesFor({
      cliPathSetting: "~/omp",
      homedir: "/home/us$&er",
      platform: "linux",
    });
    expect(candidates[0]?.command).toBe("/home/us$&er/omp");
  });

  test("wraps a cli.ts source-checkout setting in a bun invocation", () => {
    const candidates = candidatesFor({
      cliPathSetting: "/repo/packages/coding-agent/src/cli.ts",
      homedir: "/home/x",
      platform: "linux",
    });
    expect(candidates[0]).toEqual({
      command: "bun",
      args: ["/repo/packages/coding-agent/src/cli.ts"],
      source: "setting",
    });
  });

  test("orders PATH before well-known dirs before bun-source", () => {
    const candidates = candidatesFor({ cliPathSetting: "", homedir: "/home/x", platform: "linux" });
    const sources = candidates.map((c) => c.source);
    expect(sources.indexOf("path")).toBeLessThan(sources.indexOf("well-known-dir"));
    expect(sources.indexOf("well-known-dir")).toBeLessThan(sources.indexOf("bun-source"));
  });

  test("includes darwin-specific well-known dirs only on darwin", () => {
    const darwinCandidates = candidatesFor({
      cliPathSetting: "",
      homedir: "/home/x",
      platform: "darwin",
    });
    const linuxCandidates = candidatesFor({
      cliPathSetting: "",
      homedir: "/home/x",
      platform: "linux",
    });
    expect(darwinCandidates.some((c) => c.command === path.join("/opt/homebrew/bin", "omp"))).toBe(
      true,
    );
    expect(linuxCandidates.some((c) => c.command === path.join("/opt/homebrew/bin", "omp"))).toBe(
      false,
    );
  });

  test("includes a win32 LOCALAPPDATA candidate only on win32", () => {
    const win32Candidates = candidatesFor({
      cliPathSetting: "",
      homedir: "C:\\Users\\x",
      platform: "win32",
    });
    const linuxCandidates = candidatesFor({
      cliPathSetting: "",
      homedir: "/home/x",
      platform: "linux",
    });
    const localAppData = process.env.LOCALAPPDATA ?? path.join("C:\\Users\\x", "AppData", "Local");
    expect(
      win32Candidates.some((c) => c.command === path.join(localAppData, "omp", "omp.exe")),
    ).toBe(true);
    expect(linuxCandidates.some((c) => c.command.includes("omp.exe"))).toBe(false);
  });

  test("well-known unix dirs are rooted under the provided homedir", () => {
    const candidates = candidatesFor({
      cliPathSetting: "",
      homedir: "/home/custom",
      platform: "linux",
    });
    expect(
      candidates.some((c) => c.command === path.join("/home/custom", ".local/bin", "omp")),
    ).toBe(true);
    expect(candidates.some((c) => c.command === path.join("/home/custom", ".bun/bin", "omp"))).toBe(
      true,
    );
  });
});

describe("parseVersion", () => {
  test("extracts a semver from omp/<version> output", () => {
    expect(parseVersion("omp/18.0.3")).toBe("18.0.3");
    expect(parseVersion("omp/18.0.3\n")).toBe("18.0.3");
  });

  test("extracts from surrounding text", () => {
    expect(parseVersion("Oh My Pi CLI\nomp/2.1.0-beta.1\nsome other text")).toBe("2.1.0-beta.1");
  });

  test("returns undefined when no version is present", () => {
    expect(parseVersion("command not found")).toBeUndefined();
    expect(parseVersion("")).toBeUndefined();
  });
});

describe("isOlderVersion", () => {
  test("compares major, minor and patch numerically", () => {
    expect(isOlderVersion("18.11.1", "18.17.0")).toBe(true);
    expect(isOlderVersion("18.9.0", "18.17.0")).toBe(true);
    expect(isOlderVersion("18.17.0", "18.17.0")).toBe(false);
    expect(isOlderVersion("19.0.0", "18.17.0")).toBe(false);
    expect(isOlderVersion("18.17.0-beta.1", "18.17.0")).toBe(false);
  });
});
