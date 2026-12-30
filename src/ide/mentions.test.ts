// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { findMentionCandidates, validateMentionPaths } from "./mentions";
import type { VscodeEnv } from "./vscode-env";
import { WorkspaceFoldersAdapter } from "./workspace-folders";

type ExcludeRules = Record<string, boolean | { when: string }>;

interface FakeUri {
  fsPath: string;
  toString(): string;
}

/** Creates the URI shape the facade hands to the code under test. */
function uri(fsPath: string): FakeUri {
  return { fsPath, toString: () => fsPath };
}

/** Matches a file inside a directory of this name: a native exclude prunes whole directories. */
function insideDirectory(name: string): (relativePath: string) => boolean {
  return (relativePath) => relativePath.split("/").slice(0, -1).includes(name);
}

// What the native search does for each verbatim pattern the tests configure. An unlisted pattern
// throws, so a rewritten pattern cannot pass silently.
const NATIVE_EXCLUDES: Record<string, (relativePath: string) => boolean> = {
  "**/node_modules": insideDirectory("node_modules"),
  "**/dist": insideDirectory("dist"),
  "**/*.{log,tmp}": (relativePath) => /\.(?:log|tmp)$/.test(relativePath),
  "**/build/": insideDirectory("build"),
  out: (relativePath) => relativePath.startsWith("out/"),
  "{**/node_modules,**/dist}": (relativePath) =>
    insideDirectory("node_modules")(relativePath) || insideDirectory("dist")(relativePath),
};

/**
 * Builds a facade whose findFiles behaves like the native search over a fake disk.
 *
 * files.exclude is modeled as hiding `x.js` beside an `x.ts` sibling. Every exclude except null
 * applies it, and a string exclude also hides its own pattern's matches.
 */
function fakeEnv(
  disk: readonly string[],
  searchExclude: (root: string) => ExcludeRules = () => ({}),
): VscodeEnv {
  return {
    Uri: { file: uri },
    RelativePattern: class {
      constructor(
        readonly base: FakeUri,
        readonly pattern: string,
      ) {}
    },
    workspace: {
      getConfiguration: (section: string, scope?: FakeUri) => ({
        get: () => (section === "search" ? searchExclude(scope?.fsPath ?? "") : {}),
      }),
      findFiles: async (
        include: { base: FakeUri },
        exclude: string | undefined,
        _maxResults: undefined,
        token: { isCancellationRequested: boolean },
      ) => {
        if (token.isCancellationRequested) {
          return [];
        }
        const root = include.base.fsPath;
        const hiddenByFilesExclude = (file: string) =>
          file.endsWith(".js") && disk.includes(file.replace(/js$/, "ts"));
        const matches = exclude === undefined ? () => false : NATIVE_EXCLUDES[exclude];
        if (!matches) {
          throw new Error(`unexpected exclude pattern: ${exclude}`);
        }
        const excluded = (file: string) =>
          hiddenByFilesExclude(file) || matches(file.slice(root.length + 1));

        return disk.filter((file) => file.startsWith(`${root}/`) && !excluded(file)).map(uri);
      },
    },
  } as unknown as VscodeEnv;
}

/** Records the exclude pattern of every native scan the facade runs. */
function recordExcludes(env: VscodeEnv): unknown[] {
  const excludes: unknown[] = [];
  const findFiles = env.workspace.findFiles;
  env.workspace.findFiles = async (include, exclude, maxResults, token) => {
    excludes.push(exclude);

    return findFiles(include, exclude, maxResults, token);
  };

  return excludes;
}

const CONTINUE = { isCancellationRequested: false } as never;

describe("findMentionCandidates", () => {
  test("applies directory and brace search exclusions while keeping conditional file exclusions", async () => {
    const env = fakeEnv(
      [
        "/workspace/src/App.ts",
        "/workspace/src/App.tsx",
        "/workspace/src/App.js",
        "/workspace/src/legacy.js",
        "/workspace/logs/build.log",
        "/workspace/node_modules/pkg/index.js",
        "/workspace/packages/app/node_modules/dep/index.ts",
        "/workspace/.cache/data.tmp",
      ],
      () => ({
        "**/node_modules": true,
        "**/*.{log,tmp}": true,
        "**/.git": false,
        "**/*.js": { when: "$(basename).ts" },
      }),
    );

    expect(
      await findMentionCandidates(
        env,
        CONTINUE,
        new WorkspaceFoldersAdapter(() => ["/workspace"], "/workspace"),
      ),
    ).toEqual(["src/App.ts", "src/App.tsx", "src/legacy.js"]);
  });

  test("scans once for simple exclusions and separately for one with its own braces", async () => {
    const env = fakeEnv(
      [
        "/workspace/src/App.ts",
        "/workspace/dist/bundle.js",
        "/workspace/logs/build.log",
        "/workspace/node_modules/pkg/index.js",
      ],
      () => ({ "**/node_modules": true, "**/*.{log,tmp}": true, "**/dist": true }),
    );
    const excludes = recordExcludes(env);

    const paths = await findMentionCandidates(
      env,
      CONTINUE,
      new WorkspaceFoldersAdapter(() => ["/workspace"], "/workspace"),
    );

    expect(paths).toEqual(["src/App.ts"]);
    expect(excludes).toEqual(["{**/node_modules,**/dist}", "**/*.{log,tmp}"]);
  });

  test.each([
    ["one simple exclusion as written", ["**/node_modules"], ["**/node_modules"]],
    [
      "root-anchored and trailing-slash exclusions on their own",
      ["**/node_modules", "out", "**/build/", "**/dist"],
      ["{**/node_modules,**/dist}", "out", "**/build/"],
    ],
  ])("scans %s", async (_name, patterns, expected) => {
    const env = fakeEnv(["/workspace/a.ts"], () =>
      Object.fromEntries(patterns.map((pattern) => [pattern, true])),
    );
    const excludes = recordExcludes(env);

    await findMentionCandidates(
      env,
      CONTINUE,
      new WorkspaceFoldersAdapter(() => ["/workspace"], "/workspace"),
    );

    expect(excludes).toEqual(expected);
  });

  test("returns every file when nothing is excluded", async () => {
    const env = fakeEnv(["/workspace/a.ts", "/workspace/node_modules/b.ts"]);

    expect(
      await findMentionCandidates(
        env,
        CONTINUE,
        new WorkspaceFoldersAdapter(() => ["/workspace"], "/workspace"),
      ),
    ).toEqual(["a.ts", "node_modules/b.ts"]);
  });

  test("applies each root's own search.exclude in a multi-root workspace", async () => {
    const env = fakeEnv(
      [
        "/repo-a/src/config.ts",
        "/repo-a/dist/bundle.js",
        "/repo-b/src/config.ts",
        "/repo-b/dist/bundle.js",
      ],
      (root): ExcludeRules => (root === "/repo-a" ? { "**/dist": true } : {}),
    );

    expect(
      await findMentionCandidates(
        env,
        CONTINUE,
        new WorkspaceFoldersAdapter(() => ["/repo-a", "/repo-b"], "/repo-a"),
      ),
    ).toEqual(["/repo-a/src/config.ts", "/repo-b/src/config.ts", "/repo-b/dist/bundle.js"]);
  });

  test("lists a file once when workspace folders overlap", async () => {
    const env = fakeEnv(["/repo/packages/app/main.ts"]);

    expect(
      await findMentionCandidates(
        env,
        CONTINUE,
        new WorkspaceFoldersAdapter(() => ["/repo", "/repo/packages/app"], "/repo"),
      ),
    ).toEqual(["/repo/packages/app/main.ts"]);
  });

  test("stops returning files once the request is cancelled", async () => {
    const env = fakeEnv(["/workspace/a.ts"]);

    expect(
      await findMentionCandidates(
        env,
        { isCancellationRequested: true } as never,
        new WorkspaceFoldersAdapter(() => ["/workspace"], "/workspace"),
      ),
    ).toEqual([]);
  });

  test("keeps files absolute when the sole workspace folder differs from the working folder", async () => {
    const env = fakeEnv(["/workspace/src/config.ts"]);

    expect(
      await findMentionCandidates(
        env,
        CONTINUE,
        new WorkspaceFoldersAdapter(() => ["/workspace"], "/resumed"),
      ),
    ).toEqual(["/workspace/src/config.ts"]);
  });
});

describe("validateMentionPaths", () => {
  const FileType = { File: 1, Directory: 2, SymbolicLink: 64 };
  const stats: Record<string, number> = {
    "/workspace/src/real.ts": FileType.File,
    "/workspace/src/link.ts": FileType.File | FileType.SymbolicLink,
    "/workspace/src": FileType.Directory,
    "/workspace/src/dir-link": FileType.Directory | FileType.SymbolicLink,
    "/elsewhere/outside.ts": FileType.File,
  };
  const env = {
    Uri: { file: uri },
    FileType,
    workspace: {
      fs: {
        stat: async ({ fsPath }: FakeUri) => {
          if (fsPath === "/workspace/src/denied.ts") {
            throw new Error("EACCES");
          }
          if (!(fsPath in stats)) {
            throw new Error("ENOENT");
          }

          return { type: stats[fsPath] };
        },
      },
    },
  } as unknown as VscodeEnv;
  const workspace = new WorkspaceFoldersAdapter(() => ["/workspace"], "/workspace");

  test("keeps relative, absolute and symlinked files and drops directories, missing and unreadable paths independently", async () => {
    expect(
      await validateMentionPaths(env, workspace, [
        "src/real.ts",
        "src",
        "src/missing.ts",
        "/elsewhere/outside.ts",
        "src/link.ts",
        "src/dir-link",
        "src/denied.ts",
        "",
      ]),
    ).toEqual(["src/real.ts", "/elsewhere/outside.ts", "src/link.ts"]);
  });

  test("answers an empty list with an empty list", async () => {
    expect(await validateMentionPaths(env, workspace, [])).toEqual([]);
  });
});
