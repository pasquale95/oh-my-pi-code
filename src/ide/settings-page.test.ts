// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { afterEach, expect, test } from "bun:test";
import { fakeLogger } from "../../test/fakes/logger";
import type { SettingsPageIntent, SettingsPageMessage } from "../protocol/settings-page";
import type { SettingsEditor } from "../session/settings-editor";
import type { SettingsRegistry } from "../session/settings-registry-runtime";
import type { DisplayLanguage } from "./display-language";
import { VscodeSettingsPageAdapter } from "./settings-page";
import type { VscodeEnv } from "./vscode-env";

// Two settings as the editor describes them, in English and without translations.
const ENTRIES = [
  {
    name: "transcriptDensity",
    page: "Chat",
    pageLabel: "Chat",
    group: "transcript",
    groupLabel: "Transcript",
    title: "Density",
    description: "Vertical spacing of transcript entries.",
  },
  {
    name: "cliPath",
    page: "General",
    pageLabel: "General",
    group: "launch",
    groupLabel: "CLI launch",
    title: "CLI path",
    description: "Path to the omp CLI.",
    placeholder: "Auto-detect",
  },
] as unknown as ReturnType<SettingsEditor["entries"]>;

/** A manifest whose cliPath description is the one VS Code already localized. */
const MANIFEST = {
  contributes: {
    configuration: {
      properties: { "omp.cliPath": { description: "Percorso della CLI omp." } },
    },
  },
};

// Tests share the catalog, so a bundle never leaks into the next test.
afterEach(() => l10n.config({ contents: {} }));

/**
 * Reads, per setting, the highest edit a host message says it has answered.
 *
 * @param message the message the host posted
 * @returns the answered edit ids by setting name
 */
function answered(message: SettingsPageMessage): Record<string, number> {
  return Object.fromEntries(
    message.entries.flatMap((entry) =>
      entry.answeredEdit === undefined ? [] : [[entry.name, entry.answeredEdit]],
    ),
  );
}

/**
 * The page adapter over a fake editor window that records panels, messages and commands.
 *
 * @param manifest the extension manifest the adapter reads the version and descriptions from
 * @param display the language the page is built for; VS Code's when absent
 * @returns the adapter and what the fake window recorded
 */
function setup(manifest: object = {}, display?: DisplayLanguage) {
  const posted: SettingsPageMessage[] = [];
  const changes: [string, unknown][] = [];
  const executed: string[] = [];
  const errors: string[] = [];
  const titles: string[] = [];
  const handlers = new Map<string, () => void>();
  let panels = 0;
  let reveals = 0;
  let receive: ((intent: SettingsPageIntent) => Promise<void>) | undefined;
  let closePanel: (() => void) | undefined;
  let settingChanged: (() => void) | undefined;
  let failWrites = false;
  let failCommand = false;
  let webview: { html: string } | undefined;

  // A panel that captures the page's listener and the host's messages.
  const env = {
    Uri: { joinPath: (_base: unknown, ...segments: string[]) => segments.join("/") },
    ViewColumn: { Active: -1 },
    env: { language: "en" },
    l10n: { bundle: undefined },
    Disposable: {
      from: (...items: { dispose(): void }[]) => ({
        dispose: () => items.forEach((item) => item.dispose()),
      }),
    },
    commands: {
      registerCommand: (id: string, handler: () => void) => {
        handlers.set(id, handler);

        return { dispose: () => handlers.delete(id) };
      },
      executeCommand: async (id: string) => {
        executed.push(id);
        if (id === "omp.openOmpSettings" && failCommand) {
          throw new Error("command failed");
        }
      },
    },
    window: {
      showErrorMessage: (message: string) => errors.push(message),
      createWebviewPanel: (_id: string, title: string) => {
        titles.push(title);
        panels += 1;

        webview = {
          html: "",
          cspSource: "vscode-webview://test",
          asWebviewUri: (uri: string) => `vscode-webview://test/${uri}`,
          onDidReceiveMessage: (listener: typeof receive) => {
            receive = listener;

            return { dispose: () => (receive = undefined) };
          },
          postMessage: async (message: SettingsPageMessage) => posted.push(message),
        } as typeof webview;

        return {
          webview,
          reveal: () => (reveals += 1),
          onDidDispose: (listener: () => void) => {
            closePanel = listener;
            return { dispose: () => {} };
          },
          dispose: () => closePanel?.(),
        };
      },
    },
  } as unknown as VscodeEnv;

  // The editor accepts only the density setting, like a registry with one entry.
  const editor = {
    entries: () => ENTRIES,
    set: async (name: string, value: unknown) => {
      if (failWrites) {
        throw new Error("settings.json is read-only");
      }
      if (name !== "transcriptDensity") {
        return false;
      }
      changes.push([name, value]);

      return true;
    },
  } as unknown as SettingsEditor;
  const settings = {
    onChange: (listener: () => void) => {
      settingChanged = listener;

      return { dispose: () => (settingChanged = undefined) };
    },
  } as unknown as SettingsRegistry;
  const page = new VscodeSettingsPageAdapter(
    env,
    "ext" as never,
    { version: "1.2.3", ...manifest },
    settings,
    editor,
    fakeLogger(),
    display,
  );

  return {
    page,
    posted,
    changes,
    executed,
    errors,
    titles,
    handlers,
    panelCount: () => panels,
    revealCount: () => reveals,
    open: () => handlers.get("omp.openSettings")!(),
    send: async (intent: SettingsPageIntent) => {
      // The listener hands back the request queue, so waiting on it waits for the reply.
      await receive?.(intent);
    },
    close: () => closePanel?.(),
    changeSetting: () => settingChanged?.(),
    failWrites: () => (failWrites = true),
    failCommand: () => (failCommand = true),
    html: () => webview?.html ?? "",
  };
}

test("opens one tab and brings it forward on the next request", () => {
  const state = setup();
  state.open();
  state.open();
  expect(state.panelCount()).toBe(1);
  expect(state.revealCount()).toBe(1);

  // A closed tab is created again.
  state.close();
  state.open();
  expect(state.panelCount()).toBe(2);
});

test("sends the settings when the page loads and whenever a setting changes", async () => {
  const state = setup();
  state.open();
  await state.send({ kind: "settingsPageReady" });
  state.changeSetting();
  expect(state.posted).toEqual([
    { kind: "settingsPage", version: "1.2.3", entries: ENTRIES },
    { kind: "settingsPage", version: "1.2.3", entries: ENTRIES },
  ]);

  // Nothing is posted once the tab is closed.
  state.close();
  state.changeSetting();
  expect(state.posted).toHaveLength(2);
});

test("applies a change and a reset, and answers each with the stored state", async () => {
  const state = setup();
  state.open();
  await state.send({
    kind: "setSetting",
    name: "transcriptDensity",
    value: "compact",
    editId: 1,
  });
  await state.send({ kind: "resetSetting", name: "transcriptDensity" });
  expect(state.changes).toEqual([
    ["transcriptDensity", "compact"],
    ["transcriptDensity", undefined],
  ]);

  // Each reply carries the highest edit answered for its setting, and only that setting's.
  expect(state.posted.map(answered)).toEqual([{ transcriptDensity: 1 }, { transcriptDensity: 1 }]);
});

test("every message carries the highest answered edit until a new page loads", async () => {
  const state = setup();
  state.open();
  await state.send({ kind: "setSetting", name: "transcriptDensity", value: "compact", editId: 5 });
  await state.send({ kind: "setSetting", name: "transcriptDensity", value: "compact", editId: 3 });
  state.changeSetting();
  await state.send({
    kind: "setSetting",
    name: "transcriptDensity",
    value: "compact",
    editId: "x" as never,
  });
  await state.send({ kind: "settingsPageReady" });
  expect(state.posted.map(answered)).toEqual([
    { transcriptDensity: 5 },
    { transcriptDensity: 5 },
    { transcriptDensity: 5 },
    { transcriptDensity: 5 },
    {},
  ]);
});

test("a refused change stores nothing and still returns the stored state", async () => {
  const state = setup();
  state.open();
  await state.send({ kind: "setSetting", name: "notASetting", value: true, editId: 1 });
  expect(state.changes).toEqual([]);
  expect(state.posted).toHaveLength(1);
  expect(state.errors).toEqual([]);
});

test("a change that cannot be saved is reported to the user", async () => {
  const state = setup();
  state.open();
  state.failWrites();
  await state.send({
    kind: "setSetting",
    name: "transcriptDensity",
    value: "compact",
    editId: 1,
  });
  expect(state.errors).toHaveLength(1);
  expect(state.errors[0]).toContain("settings.json is read-only");
  expect(state.posted.map(answered)).toEqual([{ transcriptDensity: 1 }]);
});

test("a failed request does not stop the ones after it", async () => {
  const state = setup();
  state.open();
  state.failCommand();
  await state.send({ kind: "openOmpSettings" });
  await state.send({ kind: "settingsPageReady" });
  expect(state.posted).toHaveLength(1);
});

test("opens the agent's settings through its command and ignores unknown requests", async () => {
  const state = setup();
  state.open();
  await state.send({ kind: "openOmpSettings" });
  await state.send({ kind: "runAnything" } as never);
  await state.send(undefined as never);
  expect(state.executed).toEqual(["omp.openOmpSettings"]);
  expect(state.posted).toEqual([]);
});

test("disposing removes the command and closes the tab", () => {
  const state = setup();
  state.open();
  state.page.dispose();
  expect(state.handlers.has("omp.openSettings")).toBe(false);
  state.changeSetting();
  expect(state.posted).toEqual([]);
});

test("sends an empty version when the manifest has none", async () => {
  // Arrange: an extension manifest without a version field.
  const state = setup({ version: undefined });
  state.open();

  // Act: ask the host for the initial page state.
  await state.send({ kind: "settingsPageReady" });

  // Assert: the message carries an empty string rather than undefined.
  expect(state.posted[0]?.version).toBe("");
});

test("shows the description the manifest carries, which VS Code already localized", async () => {
  const state = setup(MANIFEST);
  state.open();
  await state.send({ kind: "settingsPageReady" });
  const [, cliPath] = state.posted[0]!.entries;

  // The manifest is the source of truth for a description, translated once for the native Settings UI too.
  expect(cliPath!.description).toBe("Percorso della CLI omp.");
});

test("keeps the registry description when the manifest has none for the setting", async () => {
  const state = setup(MANIFEST);
  state.open();
  await state.send({ kind: "settingsPageReady" });
  const [density] = state.posted[0]!.entries;
  expect(density!.description).toBe("Vertical spacing of transcript entries.");
});

test("translates a placeholder while the page and group keep their ids", async () => {
  // Only the placeholder is in the catalog, so the rest stays as the registry wrote it.
  l10n.config({ contents: { "Auto-detect": "Rilevamento automatico" } });
  const state = setup();
  state.open();
  await state.send({ kind: "settingsPageReady" });
  const [density, cliPath] = state.posted[0]!.entries;

  expect(cliPath!.placeholder).toBe("Rilevamento automatico");
  expect(density!.placeholder).toBeUndefined();
  expect([density!.page, density!.pageLabel, density!.group, density!.groupLabel]).toEqual([
    "Chat",
    "Chat",
    "transcript",
    "Transcript",
  ]);
  expect(cliPath!.group).toBe("launch");
});

test("titles the panel with the localized extension name", () => {
  l10n.config({ contents: { "{0} Settings": "Impostazioni di {0}" } });
  const state = setup();
  state.open();
  expect(state.titles).toEqual(["Impostazioni di Oh My Pi Code"]);
});

test("with a language override the page shows that language's descriptions and lang", async () => {
  // The chosen language's catalog replaces the manifest VS Code localized, key by key.
  const state = setup(MANIFEST, {
    language: "de",
    bundle: { X: "Y" },
    settingDescriptions: { "omp.cliPath": "Pfad zur omp-CLI." },
  });
  state.open();
  await state.send({ kind: "settingsPageReady" });
  const [density, cliPath] = state.posted[0]!.entries;

  expect(cliPath!.description).toBe("Pfad zur omp-CLI.");
  // A setting the chosen catalog lacks keeps its English description.
  expect(density!.description).toBe("Vertical spacing of transcript entries.");
  expect(state.html()).toContain('<html lang="de">');
  expect(state.html()).toContain('"Y"');
});
