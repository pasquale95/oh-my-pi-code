// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { buildRpcArgs, getNoColorEnvVars } from "./rpc-args";

describe("buildRpcArgs", () => {
  test("appends --mode rpc-ui --cwd for a single-root workspace", () => {
    expect(buildRpcArgs([], { primaryFolder: "/workspace" })).toEqual([
      "--mode",
      "rpc-ui",
      "--cwd",
      "/workspace",
    ]);
  });

  test("adds one --add-dir per additional multi-root folder", () => {
    const args = buildRpcArgs([], {
      primaryFolder: "/root",
      additionalFolders: ["/lib-a", "/lib-b"],
    });
    expect(args).toEqual([
      "--mode",
      "rpc-ui",
      "--cwd",
      "/root",
      "--add-dir",
      "/lib-a",
      "--add-dir",
      "/lib-b",
    ]);
  });

  test("appends --resume when a session file is given", () => {
    const args = buildRpcArgs([], {
      primaryFolder: "/root",
      resumeSessionFile: "/sessions/abc.jsonl",
    });
    expect(args).toEqual(["--mode", "rpc-ui", "--cwd", "/root", "--resume", "/sessions/abc.jsonl"]);
  });

  test("emits --session-dir after --cwd when a session folder is given", () => {
    const args = buildRpcArgs([], { primaryFolder: "/root", sessionDir: "/sessions" });
    expect(args).toEqual(["--mode", "rpc-ui", "--cwd", "/root", "--session-dir", "/sessions"]);
  });

  test("omits --resume entirely when no session file is given", () => {
    const args = buildRpcArgs([], { primaryFolder: "/root" });
    expect(args).not.toContain("--resume");
  });

  test("appends omp.additionalArgs verbatim, after the rest", () => {
    const args = buildRpcArgs([], {
      primaryFolder: "/root",
      additionalArgs: ["--tools", "read,edit"],
    });
    expect(args).toEqual(["--mode", "rpc-ui", "--cwd", "/root", "--tools", "read,edit"]);
  });

  test("preserves the base args (e.g. a bun source-checkout invocation) before the rpc flags", () => {
    const args = buildRpcArgs(["/repo/packages/coding-agent/src/cli.ts"], {
      primaryFolder: "/root",
    });
    expect(args).toEqual([
      "/repo/packages/coding-agent/src/cli.ts",
      "--mode",
      "rpc-ui",
      "--cwd",
      "/root",
    ]);
  });

  test("combines add-dir, resume, and additionalArgs in the documented order", () => {
    const args = buildRpcArgs([], {
      primaryFolder: "/root",
      additionalFolders: ["/lib"],
      resumeSessionFile: "/sessions/x.jsonl",
      additionalArgs: ["--api-key", "sk-test"],
    });
    expect(args).toEqual([
      "--mode",
      "rpc-ui",
      "--cwd",
      "/root",
      "--add-dir",
      "/lib",
      "--resume",
      "/sessions/x.jsonl",
      "--api-key",
      "sk-test",
    ]);
  });
});

describe("rpcEnvOverrides", () => {
  test("disables color through both detection conventions", () => {
    const env = getNoColorEnvVars();
    expect(env.NO_COLOR).toBe("1");
    expect(env.FORCE_COLOR).toBe("0");
  });
});
