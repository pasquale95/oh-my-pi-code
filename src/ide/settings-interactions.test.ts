// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { expect, test } from "bun:test";
import { SessionRuntime } from "../application/session-runtime";
import type { LoggerPort } from "../ports/platform";
import { CliNotFoundError } from "../protocol/errors";
import type { SettingKey } from "../session/settings-registry";
import { SettingsRegistry } from "../session/settings-registry-runtime";
import { SettingsInteractions } from "./settings-interactions";

/** Wraps one runtime fake as a registry holding a single conversation. */
function registryOf(runtime: unknown): never {
  return { all: () => [{ runtime }] } as never;
}

test("offers another restart for launch changes made after an accepted restart reads its inputs", async () => {
  // Hold process replacement after it captures the launch settings.
  const values = new Map<string, unknown>();
  let changed: ((key: SettingKey) => void) | undefined;
  const settings = new SettingsRegistry({
    read: <T>(key: string) => values.get(key) as T | undefined,
    readLevels: () => ({ folderValues: [] }),
    onChange: () => ({ dispose() {} }),
  });
  settings.onChange = (listener) => {
    changed = listener;
    return {
      dispose: () => {
        changed = undefined;
      },
    };
  };
  const offers: Array<{ resolve(id: string): void }> = [];
  const secondOffer = Promise.withResolvers<void>();
  const replacement = Promise.withResolvers<void>();
  const enteredRestart = Promise.withResolvers<void>();
  let launchedPath: unknown;
  // The action answer carries a stable id, so a translated label cannot change what is chosen.
  type Choice = { id: string; title: string };
  const interactions = new SettingsInteractions(
    {
      window: {
        showInformationMessage: (_message: string, ...items: Choice[]) => {
          const offer = Promise.withResolvers<Choice | undefined>();
          offers.push({ resolve: (id) => offer.resolve(items.find((item) => item.id === id)) });
          if (offers.length === 2) {
            secondOffer.resolve();
          }
          return offer.promise;
        },
      },
    } as never,
    { error() {} } as never,
    settings,
    {} as never,
    registryOf({
      restartAfterCurrent: async () => {
        const applied = settings.get("cliPath");
        launchedPath = applied;
        enteredRestart.resolve();
        await replacement.promise;
        return { cliPath: applied, additionalArgs: [] };
      },
    }),
  );

  try {
    // Change configuration again while the accepted replacement is still starting.
    values.set("omp.cliPath", "/cli/A");
    changed!("cliPath");
    offers[0]!.resolve("restart");
    await enteredRestart.promise;
    values.set("omp.cliPath", "/cli/B");
    changed!("cliPath");
    replacement.resolve();
    await replacement.promise;
    await secondOffer.promise;

    // The running process still uses A, so B needs a separate explicit offer.
    expect(launchedPath).toBe("/cli/A");
    expect(offers).toHaveLength(2);
    offers[1]!.resolve("later");
    await Promise.resolve();
  } finally {
    interactions.dispose();
  }
});

test("offers a restart for each real launch change and ignores events that change nothing", async () => {
  // Count offers and decline each one.
  let cliPath = "/cli/old";
  let changed: ((key: string) => void) | undefined;
  const settings = new SettingsRegistry({
    read: <T>(key: string) => (key === "omp.cliPath" ? cliPath : undefined) as T | undefined,
    readLevels: () => ({ folderValues: [] }),
    onChange: (listener) => {
      changed = listener;
      return { dispose() {} };
    },
  });
  let offers = 0;
  const interactions = new SettingsInteractions(
    {
      window: {
        showInformationMessage: async () => {
          offers += 1;

          return undefined;
        },
      },
    } as never,
    { error() {} } as never,
    settings,
    {} as never,
    registryOf({ restartAfterCurrent: async () => {} }),
  );

  try {
    // A new path asks once; a repeated event with the same path asks nothing.
    cliPath = "/cli/new";
    changed!("omp.cliPath");
    await Promise.resolve();
    changed!("omp.cliPath");
    expect(offers).toBe(1);

    // Going back to the old path is a change too, since a tab may run the new one.
    cliPath = "/cli/old";
    changed!("omp.cliPath");
    expect(offers).toBe(2);
  } finally {
    interactions.dispose();
  }
});

for (const disposed of [false, true]) {
  test(
    disposed
      ? "does not launch accepted settings after disposal during an independent restart"
      : "applies accepted settings after an independent restart has read older inputs",
    async () => {
      // Hold an independent restart after the real runtime reads its configured path.
      const values = new Map<string, unknown>([["omp.cliPath", "/cli/A"]]);
      let changed: ((key: string) => void) | undefined;
      const settings = new SettingsRegistry({
        read: <T>(key: string) => values.get(key) as T | undefined,
        readLevels: () => ({ folderValues: [] }),
        onChange: (listener) => {
          changed = listener;
          return { dispose() {} };
        },
      });
      const firstLookup = Promise.withResolvers<void>();
      const paths: string[] = [];
      let activeLookups = 0;
      let maxActiveLookups = 0;
      const logger: LoggerPort = {
        child() {
          return this;
        },
        trace() {},
        debug() {},
        info() {},
        warn() {},
        error() {},
        dispose() {},
      };
      const runtime = new SessionRuntime({
        settings,
        warnedCliVersions: new Set(),
        workspace: {
          workingFolder: "/workspace",
          isWorkingFolderLocal: true,
          all: () => ["/workspace"],
          localFolders: () => ["/workspace"],
          virtualFolders: () => [],
          resolve: (path: string) => path,
          reference: (path: string) => path,
          select: () => {},
        },
        locator: {
          locate: async () => {
            paths.push(settings.get("cliPath"));
            activeLookups += 1;
            maxActiveLookups = Math.max(maxActiveLookups, activeLookups);
            if (paths.length === 1) {
              await firstLookup.promise;
            }
            activeLookups -= 1;
            throw new CliNotFoundError();
          },
        },
        editor: { isActiveTabAttachable: () => false } as never,
        hostTools: {} as never,
        hostUris: {} as never,
        notifier: {} as never,
        logger,
        chatView: { post() {} } as never,
        selection: { get: () => undefined, update: async () => {} },
        containerLauncher: {} as never,
        conversationId: "conversation",
        authBroker: {} as never,
        isDictationAvailable: true,
      });
      const choice = Promise.withResolvers<string | undefined>();
      const interactions = new SettingsInteractions(
        {
          window: {
            showInformationMessage: (_message: string, ...items: Array<{ id: string }>) =>
              choice.promise.then((id) => items.find((item) => item.id === id)),
          },
        } as never,
        logger,
        settings,
        {} as never,
        registryOf(runtime),
      );

      try {
        // Accept corrected inputs while the manual restart still owns the runtime.
        const manualRestart = runtime.restart();
        values.set("omp.cliPath", "/cli/B");
        changed!("omp.cliPath");
        choice.resolve("restart");
        await Promise.resolve();
        expect(paths).toEqual(["/cli/A"]);
        if (disposed) {
          runtime.dispose();
        }
        firstLookup.resolve();
        await manualRestart;
        await Promise.resolve();
        await Promise.resolve();

        // Accepted settings need a later lookup, never a competing or post-disposal launch.
        expect(paths).toEqual(disposed ? ["/cli/A"] : ["/cli/A", "/cli/B"]);
        expect(maxActiveLookups).toBe(1);
      } finally {
        firstLookup.resolve();
        interactions.dispose();
        runtime.dispose();
      }
    },
  );
}

test("a translated restart label still restarts through its stable action", async () => {
  // The host installs the display language's bundle before the offer opens.
  l10n.config({ contents: { "Restart CLI": "Riavvia CLI" } });
  try {
    let cliPath = "/cli/old";
    let changed: ((key: string) => void) | undefined;
    const settings = new SettingsRegistry({
      read: <T>(key: string) => (key === "omp.cliPath" ? cliPath : undefined) as T | undefined,
      readLevels: () => ({ folderValues: [] }),
      onChange: (listener) => {
        changed = listener;
        return { dispose() {} };
      },
    });
    const titles: string[] = [];
    const restarts: string[] = [];
    const interactions = new SettingsInteractions(
      {
        window: {
          showInformationMessage: async (
            _message: string,
            ...items: Array<{ id: string; title: string }>
          ) => {
            titles.push(...items.map((item) => item.title));

            return items.find((item) => item.id === "restart");
          },
        },
      } as never,
      { error() {} } as never,
      settings,
      {} as never,
      registryOf({
        restartAfterCurrent: async () => {
          restarts.push(settings.get("cliPath"));
        },
      }),
    );

    try {
      // A launch change offers both actions under their display language, and restart applies it.
      cliPath = "/cli/new";
      changed!("omp.cliPath");
      await Promise.resolve();
      await Promise.resolve();

      expect(titles).toEqual(["Riavvia CLI", "Later"]);
      expect(restarts).toEqual(["/cli/new"]);
    } finally {
      interactions.dispose();
    }
  } finally {
    l10n.config({ contents: {} });
  }
});

test("rebuilds the open transcript when the compaction collapse setting changes", () => {
  // Capture configuration changes and the transcript rebuilds they request.
  let changed: ((key: SettingKey) => void) | undefined;
  const settings = new SettingsRegistry({
    read: <T>() => undefined as T | undefined,
    readLevels: () => ({ folderValues: [] }),
    onChange: () => ({ dispose() {} }),
  });
  settings.onChange = (listener) => {
    changed = listener;
    return { dispose() {} };
  };
  const rebuilds: boolean[] = [];
  const interactions = new SettingsInteractions(
    {} as never,
    { error() {} } as never,
    settings,
    {} as never,
    registryOf({
      controller: { setHistoryExpanded: async (expanded: boolean) => void rebuilds.push(expanded) },
    }),
  );

  try {
    // The new value decides the view, so what the reader expanded is dropped.
    changed!("transcriptCollapseCompacted");

    expect(rebuilds).toEqual([false]);
  } finally {
    interactions.dispose();
  }
});

test("a change to the tips setting refreshes the open chat with the new value", () => {
  // Capture configuration changes and the display settings sent to the chat view.
  let changed: ((key: SettingKey) => void) | undefined;
  let tips = true;
  const settings = new SettingsRegistry({
    read: <T>() => tips as T | undefined,
    readLevels: () => ({ folderValues: [] }),
    onChange: () => ({ dispose() {} }),
  });
  settings.onChange = (listener) => {
    changed = listener;
    return { dispose() {} };
  };
  const sent: boolean[] = [];
  const interactions = new SettingsInteractions(
    {} as never,
    { error() {} } as never,
    settings,
    { updateSettings: (display: { showTips: boolean }) => sent.push(display.showTips) } as never,
    registryOf({}),
  );

  try {
    // Turning tips off and on again each reach the open panes.
    tips = false;
    changed!("tipsEnabled");
    tips = true;
    changed!("tipsEnabled");

    expect(sent).toEqual([false, true]);
  } finally {
    interactions.dispose();
  }
});
