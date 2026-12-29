// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { HostStore } from "../../state/store";
import { candidateMentionPaths } from "../../transcript/helpers/user-message";

/** Subscribes standalone rendering to nothing.
 * @returns an empty unsubscribe operation
 */
const subscribeNothing = (): (() => void) => () => {};
const NO_PATHS: ReadonlySet<string> = new Set();

/**
 * Confirms eligible references without showing stale results after a conversation replacement.
 *
 * @param text the Markdown draft or user message
 * @param store the conversation host connection, absent for standalone rendering
 * @returns the confirmed file paths among those the text refers to
 */
export function useValidatedMentions(text: string, store?: HostStore): ReadonlySet<string> {
  // Workspace and session replacements invalidate confirmations without subscribing to live text.
  const readContext = useCallback(() => {
    const snapshot = store?.getSnapshot();
    return JSON.stringify([
      store?.transcriptRevision,
      snapshot?.workingFolder,
      snapshot?.workspaceFolders,
    ]);
  }, [store]);
  const context = useSyncExternalStore(store?.subscribe ?? subscribeNothing, readContext);
  // Only the referenced paths matter, so typing prose neither re-checks nor hides chips.
  const key = useMemo(() => candidateMentionPaths(text).join("\0"), [text]);
  const [result, setResult] = useState<{
    store: HostStore;
    paths: ReadonlySet<string>;
    context: string;
  }>();

  // A late reply belongs only to the references and conversation that requested it.
  useEffect(() => {
    if (!store || !key) {
      return;
    }
    let active = true;
    void store.validateMentionPaths(key.split("\0")).then(
      (confirmed) => {
        if (active) {
          setResult({ store, context, paths: new Set(confirmed) });
        }
      },
      () => {
        if (active) {
          setResult({ store, context, paths: NO_PATHS });
        }
      },
    );

    return () => {
      active = false;
    };
  }, [key, store, context]);

  // Files stay confirmed while another reference is checked, so typing one never redraws the others.
  // One that left the text is dropped at once.
  return useMemo(
    () =>
      result && result.store === store && result.context === context
        ? new Set(key.split("\0").filter((path) => result.paths.has(path)))
        : NO_PATHS,
    [result, store, context, key],
  );
}
