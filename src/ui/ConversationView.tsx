// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { HostSnapshot } from "../protocol/host-state";
import type { WebviewDisplaySettings } from "../protocol/webview-messages";
import { Header } from "./app/Header/Header";
import { useFloatingPanelBounds } from "./app/hooks/use-floating-panel-bounds";
import { useFocusRestoration } from "./app/hooks/use-focus-restoration";
import { useRevealFocus } from "./app/hooks/use-reveal-focus";
import { useViewSlide } from "./app/hooks/use-view-slide";
import { PausedBanner } from "./app/PausedBanner/PausedBanner";
import { ProcessExitBanner } from "./app/ProcessExitBanner/ProcessExitBanner";
import { SubagentRequestBanner } from "./app/SubagentRequestBanner/SubagentRequestBanner";
import { AskCard } from "./ask/AskCard/AskCard";
import { Composer } from "./composer/Composer/Composer";
import { ExtensionWidgets } from "./composer/ExtensionWidgets/ExtensionWidgets";
import { loadFileIconManifest } from "./helpers/file-icon";
import { RequestList } from "./requests/RequestList/RequestList";
import type { HostStore } from "./state/store";
import { useHostSnapshot } from "./state/use-host-snapshot";
import { ActivityRow } from "./transcript/ActivityRow/ActivityRow";
import { ApprovalList } from "./transcript/ApprovalList/ApprovalList";
import { copyWrittenReferences } from "./transcript/helpers/copy-references";
import {
  TranscriptPreferencesContext,
  type TranscriptPreferences,
} from "./transcript/helpers/transcript-preferences";
import { Transcript } from "./transcript/Transcript/Transcript";

const APPROVAL_FIELDS = ["pendingApprovals"] as const;

/**
 * Shows approvals omp asks for while it starts, when there is no transcript to hold them.
 *
 * @param props the store holding the pending approvals
 * @returns the approval list, or nothing without approvals
 */
function StartupApprovals({ store }: { store: HostStore }): ReactNode {
  const approvals = useHostSnapshot(store, APPROVAL_FIELDS)?.pendingApprovals ?? [];

  return <ApprovalList approvals={approvals} store={store} />;
}

/**
 * Settings injected at webview creation, with display preferences updated
 * through HostMessage while the chat remains open.
 */
export interface WebviewSettings extends WebviewDisplaySettings {
  // Webview URI of the material-icon-theme SVG directory.
  fileIconsBaseUri: string;
  // Webview URI of the material-icon-theme icon lookup manifest.
  fileIconsManifestUri: string;
  // When the star card may show, in milliseconds since the epoch; absent or null means never.
  starCardDueAt?: number | null;
}

export const DEFAULT_SETTINGS: WebviewSettings = {
  transcriptDensity: "comfortable",
  subagentSortOrder: "newestFirst",
  collapseThinking: false,
  thinkingPreviewLines: 5,
  autoExpandToolOutput: false,
  showStatusLine: true,
  showTips: true,
  showDictation: false,
  toolOutputPreviewLines: 5,
  toolInputPreviewLines: 5,
  fileIconsBaseUri: "",
  fileIconsManifestUri: "",
};

// Connection states that have no chat to show before the first session exists.
const SETUP_STATES: Partial<Record<HostSnapshot["connectionState"], true>> = {
  locating: true,
  starting: true,
  handshaking: true,
  dead: true,
};

/**
 * One conversation's view: header, transcript, modal overlays, composer dock.
 *
 * @param store the conversation's authoritative host store; the view subscribes only to initialization and session identity
 * @param settings GUI-only transcript and file-icon settings supplied by the host
 * @returns the conversation view, or a connecting placeholder before the first snapshot
 */
export function ConversationView({
  store,
  settings = DEFAULT_SETTINGS,
}: {
  store: HostStore;
  settings?: WebviewSettings;
}): ReactNode {
  // Only initialization and session identity belong to the shell subscription.
  const getSessionId = useCallback(() => {
    const snapshot = store.getSnapshot();

    return snapshot ? (snapshot.sessionState?.sessionId ?? null) : undefined;
  }, [store]);
  const sessionId = useSyncExternalStore(store.subscribe, getSessionId);
  // Replace the chat with startup progress or setup help until omp first connects.
  const getNeedsSetup = useCallback(() => {
    const snapshot = store.getSnapshot();

    return (
      snapshot !== undefined &&
      SETUP_STATES[snapshot.connectionState] === true &&
      !snapshot.sessionState &&
      snapshot.entries.length === 0
    );
  }, [store]);
  const needsSetup = useSyncExternalStore(store.subscribe, getNeedsSetup);
  const [fileIconsRevision, refreshFileIcons] = useState(0);
  const [sessionIdentity, setSessionIdentity] = useState<{
    id: string | undefined;
    revision: number;
  }>({ id: undefined, revision: 0 });

  // Keep session-scoped UI until an established session changes to another session.
  let sessionRevision = sessionIdentity.revision;
  if (typeof sessionId === "string" && sessionId !== sessionIdentity.id) {
    sessionRevision += sessionIdentity.id === undefined ? 0 : 1;
    setSessionIdentity({ id: sessionId, revision: sessionRevision });
  }

  // Load the icon manifest once per URI and refresh only while mounted.
  useEffect(() => {
    if (!settings.fileIconsManifestUri) {
      return;
    }
    let mounted = true;
    void loadFileIconManifest(settings.fileIconsManifestUri).then(() => {
      if (mounted) {
        refreshFileIcons((version) => version + 1);
      }
    });

    return () => {
      mounted = false;
    };
  }, [settings.fileIconsManifestUri]);

  // Restore the last deliberate control focus after transient UI interactions.
  useFocusRestoration();

  // Focus the request selected by a native notification, searching only this conversation.
  const appRoot = useRef<HTMLDivElement>(null);
  useRevealFocus(store, appRoot);
  useFloatingPanelBounds(appRoot, sessionId !== undefined);
  useViewSlide(store, appRoot);

  // One stable object, so transcript blocks rerender only when a preview preference changes.
  const {
    autoExpandToolOutput,
    toolInputPreviewLines,
    toolOutputPreviewLines,
    thinkingPreviewLines,
  } = settings;
  const preferences = useMemo<TranscriptPreferences>(
    () => ({
      autoExpandOutput: autoExpandToolOutput,
      inputPreviewLines: toolInputPreviewLines,
      outputPreviewLines: toolOutputPreviewLines,
      thinkingPreviewLines,
    }),
    [autoExpandToolOutput, toolInputPreviewLines, toolOutputPreviewLines, thinkingPreviewLines],
  );

  // Wait for the host's first snapshot before rendering the session.
  if (sessionId === undefined) {
    return <div className="omp-loading">{l10n.t("Connecting to omp…")}</div>;
  }

  return (
    <div ref={appRoot} className="omp-app" onCopy={copyWrittenReferences}>
      <Header key={`header:${sessionRevision}`} store={store} />
      {needsSetup ? (
        <div className="omp-setup">
          <ProcessExitBanner store={store} setup />
          {/* omp may wait on a dialog before it finishes starting. */}
          <TranscriptPreferencesContext value={preferences}>
            <StartupApprovals store={store} />
          </TranscriptPreferencesContext>
          <AskCard store={store} />
          <RequestList store={store} />
        </div>
      ) : (
        <>
          <Transcript
            key={`transcript:${sessionRevision}`}
            store={store}
            density={settings.transcriptDensity}
            showTips={settings.showTips}
            starCardDueAt={settings.starCardDueAt}
            collapseThinking={settings.collapseThinking}
            preferences={preferences}
            fileIconsRevision={fileIconsRevision}
          />
          <AskCard store={store} />
          <RequestList store={store} />
          <ProcessExitBanner store={store} />
          <SubagentRequestBanner store={store} />
          <PausedBanner store={store} />
          <ExtensionWidgets store={store} placement="aboveEditor" />
          <ActivityRow store={store} />
          <Composer
            key={`composer:${sessionRevision}`}
            store={store}
            fileIconsRevision={fileIconsRevision}
            density={settings.transcriptDensity}
            showStatusLine={settings.showStatusLine}
            showDictation={settings.showDictation}
            subagentSortOrder={settings.subagentSortOrder}
          />
          <ExtensionWidgets store={store} placement="belowEditor" />
        </>
      )}
    </div>
  );
}
