// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { ToolOutputDocuments } from "./tool-output-documents";
import type { VscodeEnv } from "./vscode-env";

interface FakeUri {
  fsPath: string;
  scheme?: string;
  toString(): string;
}

type Provider = { provideTextDocumentContent(uri: FakeUri): string | undefined };

/** Builds the slice of the VS Code facade the document store uses. */
function fakeEnv(overrides: {
  registerTextDocumentContentProvider?: (scheme: string, provider: Provider) => { dispose(): void };
  onDidCloseTextDocument?: (listener: (document: { uri: FakeUri }) => void) => {
    dispose(): void;
  };
  showTextDocument?: (uri: FakeUri, options?: { preview: boolean }) => Promise<unknown>;
}): VscodeEnv {
  return {
    window: { showTextDocument: overrides.showTextDocument ?? (async () => ({})) },
    workspace: {
      registerTextDocumentContentProvider: overrides.registerTextDocumentContentProvider,
      onDidCloseTextDocument: overrides.onDidCloseTextDocument ?? (() => ({ dispose() {} })),
    },
    Uri: {
      parse: (value: string): FakeUri => {
        const url = new URL(value);
        return { fsPath: url.pathname, scheme: url.protocol.slice(0, -1), toString: () => value };
      },
    },
  } as unknown as VscodeEnv;
}

describe("ToolOutputDocuments.open", () => {
  test("opens isolated read-only output snapshots and releases closed content", async () => {
    // Set up a virtual-output provider and close listener

    let provider: Provider | undefined;
    let closed: ((document: { uri: FakeUri }) => void) | undefined;
    const opened: FakeUri[] = [];
    const documents = new ToolOutputDocuments(
      fakeEnv({
        registerTextDocumentContentProvider: (scheme, value) => {
          expect(scheme).toBe("omp-tool-output");
          provider = value;
          return { dispose() {} };
        },
        onDidCloseTextDocument: (listener) => {
          closed = listener;
          return { dispose() {} };
        },
        showTextDocument: async (uri, options) => {
          expect(options).toEqual({ preview: false });
          opened.push(uri);
          return {};
        },
      }),
    );

    await documents.open("Build output", "first snapshot");
    await documents.open("Build output", "second snapshot");

    expect(opened).toHaveLength(2);
    expect(opened[0]?.scheme).toBe("omp-tool-output");
    expect(opened[0]?.toString()).toContain("Build%20output");
    expect(opened[0]?.toString()).not.toContain("first snapshot");
    expect(documents.isToolOutputUri(opened[0] as never)).toBe(true);
    expect(provider?.provideTextDocumentContent(opened[0]!)).toBe("first snapshot");
    expect(provider?.provideTextDocumentContent(opened[1]!)).toBe("second snapshot");
    closed?.({ uri: opened[0]! });
    expect(provider?.provideTextDocumentContent(opened[0]!)).toBeUndefined();
    expect(provider?.provideTextDocumentContent(opened[1]!)).toBe("second snapshot");
  });

  test("a new store cannot reuse a still-open document from a previous one", async () => {
    // Set up a host that retains virtual documents by URI

    const cachedDocuments = new Map<string, string | undefined>();
    let provider: Provider | undefined;
    const shown: (string | undefined)[] = [];
    const env = fakeEnv({
      registerTextDocumentContentProvider: (_, value) => {
        provider = value;
        return { dispose() {} };
      },
      showTextDocument: async (uri) => {
        const key = uri.toString();
        if (!cachedDocuments.has(key)) {
          cachedDocuments.set(key, provider?.provideTextDocumentContent(uri));
        }
        shown.push(cachedDocuments.get(key));
        return {};
      },
    });
    const first = new ToolOutputDocuments(env);
    await first.open("bash tool output", "old session");
    first.dispose();
    const second = new ToolOutputDocuments(env);
    await second.open("bash tool output", "new session");
    expect(shown).toEqual(["old session", "new session"]);
    second.dispose();
  });

  test("releases output content when opening the tab fails", async () => {
    // Set up a store whose output tab cannot open

    let provider: Provider | undefined;
    let opened: FakeUri | undefined;
    const documents = new ToolOutputDocuments(
      fakeEnv({
        registerTextDocumentContentProvider: (_, value) => {
          provider = value;
          return { dispose() {} };
        },
        showTextDocument: async (uri) => {
          opened = uri;
          throw new Error("editor unavailable");
        },
      }),
    );

    await expect(documents.open("Failed output", "discard me")).rejects.toThrow(
      "editor unavailable",
    );
    expect(provider?.provideTextDocumentContent(opened!)).toBeUndefined();
  });

  test("releases output content and registrations on disposal", async () => {
    // Set up a store that records provider disposals

    let provider: Provider | undefined;
    let opened: FakeUri | undefined;
    let disposals = 0;
    const documents = new ToolOutputDocuments(
      fakeEnv({
        registerTextDocumentContentProvider: (_, value) => {
          provider = value;
          return { dispose: () => disposals++ };
        },
        onDidCloseTextDocument: () => ({ dispose: () => disposals++ }),
        showTextDocument: async (uri) => {
          opened = uri;
          return {};
        },
      }),
    );

    await documents.open("Output", "discard me");
    documents.dispose();
    expect(provider?.provideTextDocumentContent(opened!)).toBeUndefined();
    expect(disposals).toBe(2);
  });
});
