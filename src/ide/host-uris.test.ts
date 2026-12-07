// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RpcHostUriRequest } from "../protocol/omp";
import { handleHostUriRequest, parseVscodeUri } from "./host-uris";
import type { VscodeEnv } from "./vscode-env";
import { WorkspaceFoldersAdapter } from "./workspace-folders";

/** A workspace tracker over a fixed folder list, standing in for the editor's folders. */
function workspaceAt(
  folders: readonly string[],
  workingFolder = folders[0] ?? "",
): WorkspaceFoldersAdapter {
  return new WorkspaceFoldersAdapter(() => folders, workingFolder);
}

/** A read request for `url`. */
function readRequest(url: string): RpcHostUriRequest {
  return { type: "host_uri_request", id: "req-1", operation: "read", url };
}

/**
 * A VS Code facade that serves text per absolute path and records every
 * document it was asked to open, so a rejection can be checked for side effects.
 */
function fakeEnv(documents: Record<string, string> = {}): VscodeEnv & {
  readonly opened: string[];
} {
  // Record every open attempt, so a rejected read can prove it opened nothing.
  const opened: string[] = [];

  return {
    opened,
    Uri: { file: (path: string) => ({ fsPath: path }) },
    workspace: {
      openTextDocument: async (uri: { fsPath: string }) => {
        opened.push(uri.fsPath);

        // Serve the scripted text, failing like the editor does for a missing file.
        const text = documents[uri.fsPath];
        if (text === undefined) {
          throw new Error(`no such document: ${uri.fsPath}`);
        }

        return { getText: () => text };
      },
    },
  } as unknown as VscodeEnv & { readonly opened: string[] };
}

describe("parseVscodeUri", () => {
  test("reconstructs host+pathname when the URL has no third slash", () => {
    expect(parseVscodeUri("vscode://src/extension.ts")).toBe("src/extension.ts");
  });

  test("uses pathname alone when the URL has a leading triple slash", () => {
    expect(parseVscodeUri("vscode:///src/extension.ts")).toBe("src/extension.ts");
  });

  test("handles a single path segment with no further nesting", () => {
    expect(parseVscodeUri("vscode://package.json")).toBe("package.json");
  });

  test("decodes percent-encoded characters in both host and pathname", () => {
    expect(parseVscodeUri("vscode://src/my%20file.ts")).toBe("src/my file.ts");
  });

  test("returns undefined for a non-vscode scheme", () => {
    expect(parseVscodeUri("local://PLAN.md")).toBeUndefined();
  });

  test("returns undefined for an unparseable string", () => {
    expect(parseVscodeUri("not a url")).toBeUndefined();
  });

  test("returns undefined when there is no path at all", () => {
    expect(parseVscodeUri("vscode://")).toBeUndefined();
  });

  test("returns undefined instead of throwing on a malformed escape", () => {
    expect(parseVscodeUri("vscode://%ZZ")).toBeUndefined();
  });
});

describe("handleHostUriRequest", () => {
  let base: string;
  let firstRoot: string;
  let secondRoot: string;
  let outside: string;

  beforeAll(async () => {
    // Two workspace folders, one external folder, each with real files on disk.
    base = await mkdtemp(join(tmpdir(), "omp-host-uris-"));
    firstRoot = join(base, "first");
    secondRoot = join(base, "second");
    outside = join(base, "outside");
    await mkdir(join(firstRoot, "src"), { recursive: true });
    await mkdir(join(secondRoot, "src"), { recursive: true });
    await mkdir(outside, { recursive: true });

    // Seed same-named files in both roots, so only containment tells them apart.
    await writeFile(join(firstRoot, "src", "x.ts"), "first live content");
    await writeFile(join(secondRoot, "src", "x.ts"), "second live content");
    await writeFile(join(outside, "secret.txt"), "outside content");
    await writeFile(join(outside, "linked.txt"), "outside link target");
  });

  afterAll(async () => {
    await rm(base, { recursive: true, force: true });
  });

  test("reads the live buffer content for a parseable vscode:// read request", async () => {
    const env = fakeEnv({ [join(firstRoot, "src", "x.ts")]: "live content" });

    const result = await handleHostUriRequest(
      env,
      readRequest("vscode://src/x.ts"),
      workspaceAt([firstRoot]),
    );

    expect(result).toEqual({
      type: "host_uri_result",
      id: "req-1",
      content: "live content",
      contentType: "text/plain",
    });
  });

  test("reads an unsaved buffer inside the workspace folder", async () => {
    const env = fakeEnv({ [join(firstRoot, "src", "x.ts")]: "unsaved edit" });

    const result = await handleHostUriRequest(
      env,
      readRequest("vscode:///src/x.ts"),
      workspaceAt([firstRoot]),
    );

    expect(result.content).toBe("unsaved edit");
  });

  test("rejects plain traversal and opens nothing", async () => {
    const env = fakeEnv();

    const result = await handleHostUriRequest(
      env,
      readRequest("vscode://../outside/secret.txt"),
      workspaceAt([firstRoot]),
    );

    expect(result.isError).toBe(true);
    expect(result.content).toBeUndefined();
    expect(env.opened).toEqual([]);
  });

  test("rejects encoded traversal and opens nothing", async () => {
    const env = fakeEnv();

    const result = await handleHostUriRequest(
      env,
      readRequest("vscode://..%2F..%2Foutside%2Fsecret.txt"),
      workspaceAt([firstRoot]),
    );

    expect(result.isError).toBe(true);
    expect(env.opened).toEqual([]);
  });

  test("rejects an encoded absolute path outside every folder and opens nothing", async () => {
    const env = fakeEnv();

    const result = await handleHostUriRequest(
      env,
      readRequest(`vscode://${encodeURIComponent(join(outside, "secret.txt"))}`),
      workspaceAt([firstRoot]),
    );

    expect(result.isError).toBe(true);
    expect(env.opened).toEqual([]);
  });

  test("rejects a sibling folder that only shares the root's name prefix", async () => {
    const sibling = `${firstRoot}-sibling`;
    await mkdir(sibling, { recursive: true });
    const env = fakeEnv();

    const result = await handleHostUriRequest(
      env,
      readRequest(`vscode://${encodeURIComponent(join(sibling, "secret.txt"))}`),
      workspaceAt([firstRoot]),
    );

    expect(result.isError).toBe(true);
    expect(env.opened).toEqual([]);
  });

  test("rejects a symlink that points outside the workspace folders", async () => {
    // A link that sits in the folder but resolves to an external file.
    const link = join(firstRoot, "escape.txt");
    await symlink(join(outside, "linked.txt"), link);
    const env = fakeEnv();

    const result = await handleHostUriRequest(
      env,
      readRequest("vscode://escape.txt"),
      workspaceAt([firstRoot]),
    );

    expect(result.isError).toBe(true);
    expect(env.opened).toEqual([]);
  });

  test("allows a symlink inside one folder whose target is another open folder", async () => {
    // Both ends of the link live in folders the user opened.
    const link = join(firstRoot, "shared.ts");
    const target = join(secondRoot, "src", "x.ts");
    await symlink(target, link);
    const env = fakeEnv({ [link]: "shared content" });

    const result = await handleHostUriRequest(
      env,
      readRequest("vscode://shared.ts"),
      workspaceAt([firstRoot, secondRoot]),
    );

    expect(result.content).toBe("shared content");
  });

  test("reads through a workspace folder that is itself a symlink", async () => {
    // Anchor the window on a link, as a symlinked project directory would.
    const realRoot = join(base, "real-root");
    const linkedRoot = join(base, "linked-root");
    await mkdir(join(realRoot, "src"), { recursive: true });
    await writeFile(join(realRoot, "src", "x.ts"), "linked root content");
    await symlink(realRoot, linkedRoot);
    const env = fakeEnv({ [join(linkedRoot, "src", "x.ts")]: "linked root content" });

    const result = await handleHostUriRequest(
      env,
      readRequest("vscode://src/x.ts"),
      workspaceAt([linkedRoot]),
    );

    expect(result.content).toBe("linked root content");
  });

  test("reads the same relative path from a second workspace folder", async () => {
    const env = fakeEnv({
      [join(firstRoot, "src", "x.ts")]: "first live content",
      [join(secondRoot, "src", "x.ts")]: "second live content",
    });

    // A relative path anchors to the working folder; an absolute one names the other root.
    const first = await handleHostUriRequest(
      env,
      readRequest("vscode://src/x.ts"),
      workspaceAt([firstRoot, secondRoot]),
    );
    const second = await handleHostUriRequest(
      env,
      readRequest(`vscode://${encodeURIComponent(join(secondRoot, "src", "x.ts"))}`),
      workspaceAt([firstRoot, secondRoot]),
    );

    expect(first.content).toBe("first live content");
    expect(second.content).toBe("second live content");
  });

  test("does not treat a working directory outside the folders as an allowed root", async () => {
    const env = fakeEnv();

    const result = await handleHostUriRequest(
      env,
      readRequest("vscode://secret.txt"),
      workspaceAt([firstRoot], outside),
    );

    expect(result.isError).toBe(true);
    expect(env.opened).toEqual([]);
  });

  test("refuses every read when no folder is open", async () => {
    const env = fakeEnv();

    const result = await handleHostUriRequest(
      env,
      readRequest("vscode://src/x.ts"),
      workspaceAt([], firstRoot),
    );

    expect(result.isError).toBe(true);
    expect(result.error).toContain("No workspace folder is open");
    expect(env.opened).toEqual([]);
  });

  test("re-reads the folder list, so a closed folder loses access", async () => {
    // A live folder list the test mutates, as closing a folder would.
    let folders: string[] = [firstRoot, secondRoot];
    const workspace = new WorkspaceFoldersAdapter(() => folders, firstRoot);
    const env = fakeEnv({ [join(secondRoot, "src", "x.ts")]: "second live content" });
    const url = `vscode://${encodeURIComponent(join(secondRoot, "src", "x.ts"))}`;

    // The second root is readable while open, and refused once it is closed.
    const before = await handleHostUriRequest(env, readRequest(url), workspace);
    folders = [firstRoot];
    const after = await handleHostUriRequest(env, readRequest(url), workspace);

    expect(before.content).toBe("second live content");
    expect(after.isError).toBe(true);
  });

  test("returns isError for a write request — the scheme is registered read-only", async () => {
    const env = fakeEnv();

    const result = await handleHostUriRequest(
      env,
      {
        type: "host_uri_request",
        id: "req-1",
        operation: "write",
        url: "vscode://src/x.ts",
        content: "new",
      },
      workspaceAt([firstRoot]),
    );

    expect(result.isError).toBe(true);
    expect(result.id).toBe("req-1");
  });

  test("returns isError when the url can't be parsed into a path", async () => {
    const env = fakeEnv();

    const result = await handleHostUriRequest(
      env,
      readRequest("not a url"),
      workspaceAt([firstRoot]),
    );

    expect(result.isError).toBe(true);
  });

  test("returns isError when openTextDocument throws (e.g. file doesn't exist)", async () => {
    const env = fakeEnv();

    const result = await handleHostUriRequest(
      env,
      readRequest("vscode://missing.ts"),
      workspaceAt([firstRoot]),
    );

    expect(result.isError).toBe(true);
    expect(result.error).toContain("no such document");
  });
});
