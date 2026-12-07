// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { posix } from "node:path";
import { fakeLogger } from "../../test/fakes/logger";
import type { EditorSyntaxTheme, HostMessage, WebviewIntent } from "../protocol/webview-messages";
import { EditorThemeInteractions } from "./editor-theme";
import type { VscodeEnv } from "./vscode-env";

const KIND = { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 };

function harness(options: {
  kind?: number;
  themes: { id?: string; label: string; path: string }[];
  files: Record<string, string>;
  // Holds back the read of one file until the test releases it.
  gatedFile?: { path: string; gate: Promise<void> };
}) {
  // Every file the reader opens, so a test can tell which files were touched.
  const reads: string[] = [];
  const env = {
    window: { activeColorTheme: { kind: options.kind ?? KIND.Dark } },
    ColorThemeKind: KIND,
    workspace: {
      fs: {
        readFile: async (uri: { path: string }) => {
          reads.push(uri.path);
          if (options.gatedFile?.path === uri.path) {
            await options.gatedFile.gate;
          }
          const content = options.files[uri.path];
          if (content === undefined) {
            throw new Error(`missing ${uri.path}`);
          }

          return new TextEncoder().encode(content);
        },
      },
    },
    extensions: {
      all: [
        {
          extensionUri: { path: "/ext" },
          packageJSON: { contributes: { themes: options.themes } },
        },
      ],
    },
    Uri: {
      joinPath: (base: { path: string }, ...segments: string[]) => ({
        path: posix.join(base.path, ...segments),
      }),
    },
  } as unknown as VscodeEnv;

  // The view records replies and resolves the wait for the next one.
  const sent: EditorSyntaxTheme[] = [];
  let delivery = Promise.withResolvers<void>();
  let receive: (intent: WebviewIntent) => void = () => {};
  const logger = fakeLogger();
  new EditorThemeInteractions(env, logger, {
    onIntent: (listener: typeof receive) => {
      receive = listener;

      return { dispose: () => {} };
    },
    post: (message: HostMessage) => {
      if (message.kind === "syntaxTheme") {
        sent.push(message.theme);
        delivery.resolve();
      }
    },
  } as never);

  // Asks for a theme the way the page does, and returns the wait for the next reply.
  const request = (themeId: string) => {
    delivery = Promise.withResolvers<void>();
    receive({ kind: "syntaxThemeRequest", themeId });

    return delivery.promise;
  };

  return { sent, reads, logger, request };
}

describe("EditorThemeInteractions", () => {
  test("sends the requested theme's rules after the rules of the themes it includes", async () => {
    // A child theme with comments includes a parent and overrides the editor text color.
    const { sent, request } = harness({
      themes: [{ id: "night-id", label: "Night", path: "./themes/night.json" }],
      files: {
        "/ext/themes/night.json": `{
          // Night builds on the base theme.
          "include": "./base.json",
          "colors": { "editor.foreground": "#eeeeee" },
          "tokenColors": [{ "scope": "keyword", "settings": { "foreground": "#ff0000" } }],
        }`,
        "/ext/themes/base.json": JSON.stringify({
          colors: { "editor.foreground": "#111111" },
          tokenColors: [{ scope: "keyword", settings: { foreground: "#0000ff" } }, "not a rule"],
        }),
      },
    });
    await request("night-id");

    // The parent rule comes first so the child's rule for the same scope wins.
    expect(sent).toEqual([
      {
        type: "dark",
        foreground: "#eeeeee",
        tokenColors: [
          { scope: "keyword", settings: { foreground: "#0000ff" } },
          { scope: "keyword", settings: { foreground: "#ff0000" } },
        ],
      },
    ]);
  });

  test("sends only the newest theme while browsing themes faster than files are read", async () => {
    // The first previewed theme reads slowly; the next one is requested before it finishes.
    const gate = Promise.withResolvers<void>();
    const { sent, request } = harness({
      kind: KIND.Light,
      themes: [
        { label: "Slow", path: "slow.json" },
        { label: "Day", path: "day.json" },
      ],
      files: {
        "/ext/slow.json": JSON.stringify({ tokenColors: [{ settings: { foreground: "#000" } }] }),
        "/ext/day.json": JSON.stringify({ tokenColors: [{ settings: { foreground: "#fff" } }] }),
      },
      gatedFile: { path: "/ext/slow.json", gate: gate.promise },
    });
    void request("Slow");
    await request("Day");

    // The older read finishes before a later request's reply, and must not overwrite newer colors.
    gate.resolve();
    await request("Day");
    const day: EditorSyntaxTheme = {
      type: "light",
      tokenColors: [{ settings: { foreground: "#fff" } }],
    };
    expect(sent).toEqual([day, day]);
  });

  test("sends only the theme type when its rules cannot be read", async () => {
    // One theme keeps its rules in a .tmTheme file, one file is missing, one id is not installed.
    const { sent, reads, logger, request } = harness({
      kind: KIND.HighContrastLight,
      themes: [
        { label: "Plist", path: "plist.json" },
        { label: "Gone", path: "gone.json" },
      ],
      files: { "/ext/plist.json": JSON.stringify({ tokenColors: "./plist.tmTheme" }) },
    });
    await request("Plist");
    await request("Gone");
    await request("../../etc/passwd");

    // The view still learns the type, the missing file is reported, and an unknown id reads nothing.
    expect(sent).toEqual([{ type: "light" }, { type: "light" }, { type: "light" }]);
    expect(logger.warnings).toHaveLength(1);
    expect(reads).toEqual(["/ext/plist.json", "/ext/gone.json"]);
  });
});
