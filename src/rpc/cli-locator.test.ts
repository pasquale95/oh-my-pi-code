// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CliSpec } from "../ports/cli";
import { CliNotFoundError } from "../protocol/errors";
import { candidatesFor } from "./cli-candidates";
import { ProcessCliLocatorAdapter, resolveFirstCandidate } from "./cli-locator";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function temporaryDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "omp-locator-"));
  dirs.push(dir);
  return dir;
}

function script(file: string, contents: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${contents}\n`);
  chmodSync(file, 0o755);
}

async function withEnv(
  values: Record<string, string | undefined>,
  run: () => Promise<void>,
): Promise<void> {
  const old = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  try {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    await run();
  } finally {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

describe("candidate selection", () => {
  test("tries PATH before well-known dirs and stops on success", async () => {
    const candidates = candidatesFor({ cliPathSetting: "", platform: "linux" });
    const expected: CliSpec = {
      command: "/custom/omp",
      args: [],
      cwd: "/",
      env: {},
      version: "19.2.0",
    };
    const tried: string[] = [];
    const result = await resolveFirstCandidate(candidates, async (candidate) => {
      tried.push(candidate.source);
      return candidate.source === "well-known-dir" ? expected : undefined;
    });
    expect(result).toEqual(expected);
    expect(tried).toEqual(["path", "well-known-dir"]);
  });
});

describe("ProcessCliLocatorAdapter", () => {
  test.skipIf(process.platform !== "win32")(
    "refuses explicitly configured batch wrappers before falling back",
    async () => {
      await expect(
        new ProcessCliLocatorAdapter().locate("C:\\some path\\omp.CMD"),
      ).rejects.toBeInstanceOf(CliNotFoundError);
    },
  );

  test.skipIf(process.platform === "win32")(
    "uses the configured executable for the exact version probe",
    async () => {
      const dir = temporaryDir();
      const file = path.join(dir, "omp with spaces");
      script(file, 'if [ "$1" = "--version" ]; then echo omp/19.4.11; else exit 1; fi');
      const spec = await new ProcessCliLocatorAdapter().locate(file);
      expect(spec).toEqual({
        command: file,
        args: [],
        cwd: process.cwd(),
        env: {},
        version: "19.4.11",
      });
    },
  );

  test.skipIf(process.platform === "win32")(
    "rejects an invalid setting instead of falling back to PATH",
    async () => {
      const dir = temporaryDir();
      script(path.join(dir, "omp"), "echo omp/19.2.0");
      await withEnv({ PATH: dir }, async () => {
        await expect(
          new ProcessCliLocatorAdapter().locate(path.join(dir, "missing")),
        ).rejects.toThrow("omp.cliPath");
      });
    },
  );

  test.skipIf(process.platform === "win32")("expands a leading ~ in the setting", async () => {
    const home = temporaryDir();
    script(path.join(home, "omp"), "echo omp/19.4.11");
    const spec = await new ProcessCliLocatorAdapter(home).locate("~/omp");
    expect(spec.command).toBe(path.join(home, "omp"));
  });

  test.skipIf(process.platform === "win32")(
    "locates a CLI older than the recommended version and reports its version",
    async () => {
      const dir = temporaryDir();
      const file = path.join(dir, "omp");
      script(file, "echo omp/19.2.1");
      const spec = await new ProcessCliLocatorAdapter().locate(file);
      expect(spec.version).toBe("19.2.1");
    },
  );

  test.skipIf(process.platform === "win32")(
    "runs configured cli.ts through an absolute Bun executable",
    async () => {
      const dir = temporaryDir();
      const bun = path.join(dir, "bun");
      const entry = path.join(dir, "source", "cli.ts");
      mkdirSync(path.dirname(entry), { recursive: true });
      writeFileSync(entry, "");
      script(bun, `if [ "$1" = '${entry}' ] && [ "$2" = '--version' ]; then echo omp/19.4.11; fi`);
      await withEnv({ PATH: dir }, async () => {
        const spec = await new ProcessCliLocatorAdapter().locate(entry);
        expect(spec.command).toBe(bun);
        expect(spec.args).toEqual([entry]);
        expect(spec.version).toBe("19.4.11");
      });
    },
  );

  test.skipIf(process.platform === "win32")(
    "reads the Bun global package bin mapping from its manifest",
    async () => {
      const dir = temporaryDir();
      const global = path.join(dir, "global");
      const root = path.join(global, "node_modules", "@oh-my-pi", "pi-coding-agent");
      const entry = path.join(root, "dist", "main.ts");
      mkdirSync(path.dirname(entry), { recursive: true });
      writeFileSync(entry, "");
      writeFileSync(
        path.join(root, "package.json"),
        JSON.stringify({ bin: { omp: "dist/main.ts" } }),
      );
      const bun = path.join(dir, "bun");
      script(bun, `if [ "$1" = '${entry}' ] && [ "$2" = '--version' ]; then echo omp/19.4.11; fi`);
      await withEnv(
        {
          PATH: dir,
          BUN_INSTALL_GLOBAL_DIR: global,
        },
        async () => {
          // The well-known install directories sit under the home directory. Point
          // discovery at an empty one, so a developer's own omp cannot win first.
          const spec = await new ProcessCliLocatorAdapter(dir).locate("");
          expect(spec.command).toBe(bun);
          expect(spec.args).toEqual([entry]);
          expect(spec.version).toBe("19.4.11");
        },
      );
    },
  );
});
