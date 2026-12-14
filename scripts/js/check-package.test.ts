// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, spyOn, test } from "bun:test";
import { catalogViolations, manifestViolations, packageViolations } from "./check-package.mjs";

const runtimeFiles = [
  "package.json",
  "package.nls.json",
  "l10n/bundle.l10n.json",
  "README.md",
  "LICENSE",
  "dist/extension.js",
  "dist/webview/main.js",
  "dist/webview/settings.js",
  "dist/webview/tool-views.js",
  "dist/webview/styles.css",
  "dist/webview/codicon.css",
  "dist/webview/codicon.ttf",
  "dist/webview/file-icons-manifest.json",
  "dist/webview/file-icons/file.svg",
  "resources/icon.png",
  "resources/icon.svg",
  "resources/icon-color.svg",
];

// These checks catch broad prefix matching and accidentally optional runtime files.
describe("package inventory", () => {
  test("accepts runtime assets and optional release notes", () => {
    expect(
      packageViolations(
        [
          ...runtimeFiles,
          "CHANGELOG.md",
          "dist/extension.js.map",
          "resources/nested/icon.svg",
          "l10n/bundle.l10n.it.json",
          "package.nls.it.json",
        ],
        "./dist/extension.js",
      ),
    ).toEqual([]);
  });

  test("rejects development files and lookalike allowlist paths", () => {
    const leaks = [
      "testworkspace/example.ts",
      ".vscode/settings.json",
      "bun.lock",
      "bun.lockb",
      "package-lock.json",
      "yarn.lock",
      "pnpm-lock.yaml",
      ".prettierrc.json",
      "scripts/js/check-package.mjs",
      "docs/developer-guide.md",
      "plans/release.md",
      "node_modules/example/index.js",
      "extension.vsix",
      "dist-old/extension.js",
      "resources-old/icon.svg",
      "README.md.bak",
      "nested/README.md",
      "l10n/bundle.l10n.it.json.bak",
      "l10n/translations.json",
    ];
    expect(packageViolations([...runtimeFiles, ...leaks], "dist/extension.js")).toEqual(
      leaks.map((file) => `Unexpected packaged file: ${file}`),
    );
  });

  test("requires every runtime asset and the manifest entrypoint", () => {
    for (const missing of runtimeFiles) {
      expect(
        packageViolations(
          runtimeFiles.filter((file) => file !== missing),
          "dist/extension.js",
        ),
      ).toEqual([`Missing required file: ${missing}`]);
    }
    expect(packageViolations(runtimeFiles, "dist/other-entrypoint.js")).toEqual([
      "Missing required file: dist/other-entrypoint.js",
    ]);
  });
});

describe("manifest translations", () => {
  test("reports a placeholder with no translation", () => {
    const manifest = {
      contributes: { commands: [{ command: "omp.x", title: "%command.omp.x.title%" }] },
    };
    expect(manifestViolations(manifest, {})).toEqual([
      "Missing translation key: command.omp.x.title",
    ]);
  });

  test("accepts every placeholder a translation covers", () => {
    const manifest = {
      contributes: {
        commands: [
          { command: "omp.x", title: "%command.omp.x.title%", category: "%category.main%" },
        ],
        views: { omp: [{ id: "omp.chat", name: "%view.omp.chat.name%" }] },
      },
    };
    expect(
      manifestViolations(manifest, {
        "command.omp.x.title": "Do the thing",
        "category.main": "Oh My Pi Code",
        "view.omp.chat.name": "Chat",
      }),
    ).toEqual([]);
  });

  test("reports each missing key once, in sorted order", () => {
    const manifest = {
      contributes: {
        commands: [
          { title: "%command.b.title%", category: "%category.main%" },
          { title: "%command.a.title%", category: "%category.main%" },
        ],
        viewsContainers: { activitybar: [{ id: "omp", title: "%viewsContainer.omp.title%" }] },
      },
    };
    expect(manifestViolations(manifest, { "category.main": "Oh My Pi Code" })).toEqual([
      "Missing translation key: command.a.title",
      "Missing translation key: command.b.title",
      "Missing translation key: viewsContainer.omp.title",
    ]);
  });

  test("ignores plain strings, ids and icons", () => {
    const manifest = {
      contributes: {
        commands: [{ command: "omp.x", title: "Plain", icon: "$(gear)" }],
        views: { omp: [{ id: "omp.chat", name: "Chat", icon: "$(comment-discussion)" }] },
      },
    };
    expect(manifestViolations(manifest, {})).toEqual([]);
  });
});

describe("translation catalog", () => {
  test("warns about an untranslated key and keeps going", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    expect(catalogViolations({ "Ask anything.": "Ask anything." }, {}, "it.json")).toEqual([]);
    expect(warn).toHaveBeenCalledWith("check-package: it.json untranslated: Ask anything.");
    warn.mockRestore();
  });

  test("accepts a translation that keeps every placeholder", () => {
    expect(
      catalogViolations(
        { "{0} questions": "{0} questions", "{0} of {1}": "{0} of {1}" },
        { "{0} questions": "{0} domande", "{0} of {1}": "{1} di {0}" },
        "it.json",
      ),
    ).toEqual([]);
  });

  test("reports a dropped, added or mistyped placeholder", () => {
    expect(
      catalogViolations(
        {
          "{0} questions": "{0} questions",
          "{1} answers": "{1} answers",
          "{0} files": "{0} files",
        },
        { "{0} questions": "domande", "{1} answers": "{O} risposte", "{0} files": "{0} file {1}" },
        "it.json",
      ),
    ).toEqual([
      "Placeholder mismatch in it.json: expected [0], got [0 1]: {0} files",
      "Placeholder mismatch in it.json: expected [0], got []: {0} questions",
      "Placeholder mismatch in it.json: expected [1], got []: {1} answers",
    ]);
  });

  test("reports a key the English catalog no longer has", () => {
    expect(catalogViolations({ Ask: "Ask" }, { Ask: "Chiedi", Old: "Vecchio" }, "it.json")).toEqual(
      ["Unknown key in it.json: Old"],
    );
  });
});
