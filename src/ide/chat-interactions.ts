// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import * as vscode from "vscode";
import type { Conversation, ConversationRegistry } from "../application/conversation-registry";
import type { TabLayout } from "../application/tab-layout";
import type { SelectionSnapshot } from "../ports/editor";
import { EXTENSION_DISPLAY_NAME } from "../protocol/branding";
import { errorMessage, SessionDeletionError } from "../protocol/errors";
import { paneConversationIds } from "../protocol/pane-tree";
import { tabStatus } from "../protocol/tab-status";
import { asThinkingLevelSetting, type ThinkingLevelSetting } from "../protocol/thinking";
import type {
  ConversationIntent,
  HostCommandName,
  WebviewIntent,
} from "../protocol/webview-messages";
import { areDroppedFiles, saveDroppedFiles } from "../session/dropped-files";
import { readSessionHeader, SessionRegistry } from "../session/session-registry";
import type { SettingsEditor } from "../session/settings-editor";
import type { VscodeChatViewAdapter } from "./chat-view";
import type { OutputChannelLoggerAdapter } from "./output-channel-logger";
import type { StarCardReminder } from "./star-card-reminder";
import type { VscodeEnv } from "./vscode-env";

// A webview can request only these named commands, never a raw VS Code command
// ID. Keeping the mapping explicit prevents a compromised webview from
// invoking arbitrary host commands.
const HOST_COMMANDS: Record<HostCommandName, string> = {
  newTab: "omp.newTab",
  splitRight: "omp.splitRight",
  splitDown: "omp.splitDown",
  closePane: "omp.closePane",
  newSession: "omp.newSession",
  forkSession: "omp.forkSession",
  clearContext: "omp.clearContext",
  deleteSession: "omp.deleteSession",
  pickModel: "omp.pickModel",
  pickThinkingLevel: "omp.pickThinkingLevel",
  compact: "omp.compact",
  handoff: "omp.handoff",
  openSettings: "omp.openSettings",
  restartCli: "omp.restartCli",
  showLogs: "omp.showLogs",
  showHotkeys: "omp.showHotkeys",
};

// Levels offered when omp does not report the model's own list.
const THINKING_LEVELS: readonly ThinkingLevelSetting[] = [
  "auto",
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

/**
 * Lists the thinking levels a session can switch to: the ones omp reports
 * for the model, in omp's order, or the fixed list when omp reports none.
 *
 * @param controller the session controller to read the levels from
 * @returns the levels the picker may offer; empty when the model has none
 */
function offeredThinkingLevels(
  controller: NonNullable<Conversation["runtime"]["controller"]>,
): ThinkingLevelSetting[] {
  // An empty list is omp's answer for a model without thinking, not a missing one.
  const reported = controller.snapshot().sessionState?.thinkingLevels;
  if (!reported) {
    return [...THINKING_LEVELS];
  }
  return reported.flatMap((level) => asThinkingLevelSetting(level) ?? []);
}

/**
 * Builds the picker items for the given levels, with labels translated when the picker opens.
 *
 * @param levels the levels to offer, in display order
 * @returns one picker item per level, carrying the level the pick applies
 */
function thinkingLevelOptions(
  levels: readonly ThinkingLevelSetting[],
): Array<{ label: string; level: ThinkingLevelSetting }> {
  const labels: Partial<Record<ThinkingLevelSetting, string>> = {
    auto: l10n.t("Auto"),
    off: l10n.t("Off"),
    minimal: l10n.t("Minimal"),
    low: l10n.t("Low"),
    medium: l10n.t("Medium"),
    high: l10n.t("High"),
    xhigh: l10n.t("Extra High"),
    max: l10n.t("Max"),
    persistent: l10n.t("Persistent"),
  };

  return levels.map((level) => ({ label: labels[level] ?? level, level }));
}

/**
 * Owns activation-scoped commands and webview interactions. Each conversation's
 * runtime owns its session connection, which can change while these registrations remain.
 */
export class ChatInteractions implements vscode.Disposable {
  readonly #registrations: vscode.Disposable;
  // Tabs with a close confirmation on screen.
  readonly #closing = new Set<string>();
  // Conversation whose message box last reported focus, so only its blur clears the shortcut context.
  #inputFocusOwner: string | undefined;

  /**
   * Registers editor interactions for the lifetime of the extension.
   *
   * @param env the VS Code API adapter
   * @param logger the output channel logger
   * @param registry the open conversations that commands and intents act on
   * @param layout the tabs that decide which conversation is focused
   * @param chatView the persistent chat view
   * @param extensionId the extension's own id, which filters the keybindings editor
   * @param settingsEditor writes the settings a webview intent may change
   * @param starCard remembers the user's answer to the star card
   */
  constructor(
    private readonly env: VscodeEnv,
    private readonly logger: OutputChannelLoggerAdapter,
    private readonly registry: ConversationRegistry,
    private readonly layout: TabLayout,
    private readonly chatView: VscodeChatViewAdapter,
    extensionId: string,
    private readonly settingsEditor: SettingsEditor,
    private readonly starCard: StarCardReminder,
  ) {
    // Register the shared intent bridge and commands once, independent of
    // connection restarts. Each session action reads the current controller.
    this.#registrations = vscode.Disposable.from(
      chatView.onIntent((intent) => this.#handleWindowIntent(intent)),
      env.commands.registerCommand("omp.newTab", () => this.#start(this.layout.open())),
      env.commands.registerCommand("omp.closeTab", async () =>
        this.#closeTab(this.layout.layout.selectedTabId),
      ),
      env.commands.registerCommand("omp.nextTab", () => this.#stepTab(1)),
      env.commands.registerCommand("omp.previousTab", () => this.#stepTab(-1)),
      this.#register("omp.splitRight", ({ id }) => this.#split(id, "right")),
      this.#register("omp.splitDown", ({ id }) => this.#split(id, "down")),
      this.#register("omp.closePane", async ({ id }) => this.#closePane(id)),
      // The webview moves keyboard focus into the pane the layout now marks as focused.
      env.commands.registerCommand("omp.focusPaneLeft", () => this.layout.moveFocus("left")),
      env.commands.registerCommand("omp.focusPaneRight", () => this.layout.moveFocus("right")),
      env.commands.registerCommand("omp.focusPaneUp", () => this.layout.moveFocus("up")),
      env.commands.registerCommand("omp.focusPaneDown", () => this.layout.moveFocus("down")),
      this.#register("omp.newSession", async ({ runtime }) => {
        // Start through the runtime so this change waits for earlier selections.
        const controller = runtime.controller;
        if (!controller) {
          env.window.showInformationMessage(l10n.t("No active omp session yet."));
          return;
        }

        // A refused change leaves the session as it was. The header button, the palette and the
        // composer all run this command, so it reports the failure itself, unless the pane closed
        // or the connection was replaced meanwhile.
        try {
          await runtime.newSession();
        } catch (error) {
          if (runtime.controller === controller) {
            env.window.showErrorMessage(
              l10n.t(
                "{0}: could not start a new session — {1}",
                EXTENSION_DISPLAY_NAME,
                errorMessage(error),
              ),
            );
          }
        }
      }),
      this.#register("omp.clearContext", async ({ runtime }) => {
        // Clear through the runtime so this change waits for earlier selections.
        const controller = runtime.controller;
        if (!controller) {
          env.window.showInformationMessage(l10n.t("No active omp session yet."));
          return;
        }

        // A refused clear, such as while a turn runs, leaves the conversation as it was and is
        // reported here, unless the connection was replaced.
        try {
          await runtime.clearContext();
        } catch (error) {
          if (runtime.controller === controller) {
            env.window.showErrorMessage(
              l10n.t(
                "{0}: could not clear the conversation — {1}",
                EXTENSION_DISPLAY_NAME,
                errorMessage(error),
              ),
            );
          }
        }
      }),
      this.#register("omp.forkSession", async ({ runtime }) => {
        // Fork through the runtime so this change waits for earlier selections.
        const controller = runtime.controller;
        if (!controller) {
          env.window.showInformationMessage(l10n.t("No active omp session yet."));
          return;
        }

        // A refused fork leaves the session as it was. The palette and the composer both run
        // this command, so it reports the failure itself, unless the connection was replaced.
        try {
          await runtime.forkSession();
        } catch (error) {
          if (runtime.controller === controller) {
            env.window.showErrorMessage(
              l10n.t(
                "{0}: could not fork the session — {1}",
                EXTENSION_DISPLAY_NAME,
                errorMessage(error),
              ),
            );
          }
        }
      }),
      this.#register("omp.deleteSession", async (conversation) =>
        this.#deleteCurrentSession(conversation),
      ),
      this.#register("omp.pickModel", async (conversation) => this.#pickModel(conversation)),
      this.#register("omp.pickThinkingLevel", async (conversation) =>
        this.#pickThinkingLevel(conversation),
      ),
      this.#register("omp.toggleDictation", ({ id }) =>
        chatView.bridge(id).post({ kind: "dictationShortcut" }),
      ),
      this.#register("omp.abort", async ({ runtime }) => {
        await runtime.controller?.abort();
      }),
      this.#register("omp.compact", async ({ runtime }) => {
        const controller = runtime.controller;
        if (!controller) {
          return;
        }
        // The controller shows a failure in the chat.
        await controller.compact().catch(() => undefined);
      }),
      this.#register("omp.handoff", async ({ runtime }, focus) => {
        const controller = runtime.controller;
        if (!controller) {
          return;
        }
        // The controller shows a failure in the chat.
        await controller
          .handoff(typeof focus === "string" ? focus : undefined)
          .catch(() => undefined);
      }),
      this.#register("omp.restartCli", async ({ runtime }) => runtime.restart()),
      env.commands.registerCommand("omp.showLogs", () => logger.show()),
      // Only this extension's own shortcuts belong in the editor it opens.
      env.commands.registerCommand("omp.showHotkeys", () =>
        env.commands.executeCommand(
          "workbench.action.openGlobalKeybindings",
          `@ext:${extensionId}`,
        ),
      ),
      this.#register("omp.runInTerminal", (conversation) => this.#runOmpInTerminal(conversation)),
      this.#register("omp.openOmpSettings", (conversation) => this.#runOmpInTerminal(conversation)),
      this.#register("omp.addFileToChat", async (conversation) =>
        this.#addFileToChat(conversation),
      ),
      this.#register("omp.addSelectionToChat", async (conversation) =>
        this.#addSelectionToChat(conversation),
      ),
      this.#register("omp.addToChat", async (conversation) => this.#addToChat(conversation)),
      this.#register("omp.focusChatInput", async ({ id }) => this.#focusChatInput(id)),
    );
  }

  /**
   * Releases all registered commands and the intent listener.
   */
  dispose(): void {
    this.#registrations.dispose();
  }

  /**
   * Resolves the conversation a command acts on.
   *
   * @param conversationId an explicit conversation id; anything else means the focused one
   * @returns the explicit conversation, the focused one, or undefined for an unknown explicit id
   */
  #target(conversationId: unknown): Conversation | undefined {
    return typeof conversationId === "string"
      ? this.registry.get(conversationId)
      : this.registry.focused;
  }

  /**
   * Registers a command that acts on an explicit or the focused conversation.
   *
   * @param command the command id
   * @param run the action, given the conversation and the command's second argument; skipped when no conversation matches
   * @returns the registration
   */
  #register(
    command: string,
    run: (conversation: Conversation, argument?: unknown) => unknown,
  ): vscode.Disposable {
    return this.env.commands.registerCommand(
      command,
      (conversationId?: unknown, argument?: unknown) => {
        const conversation = this.#target(conversationId);

        return conversation ? run(conversation, argument) : undefined;
      },
    );
  }

  /**
   * Routes window-level intents and unwraps each conversation's intents for its conversation.
   *
   * @param intent the intent received from the webview
   */
  #handleWindowIntent(intent: WebviewIntent): void {
    switch (intent.kind) {
      case "webviewReady":
        // The page rebuilds from the layout and then one snapshot per conversation.
        this.layout.publishAll();
        return;
      case "closeTab":
        void this.#closeTab(intent.tabId);
        return;
      case "selectTab":
        this.layout.select(intent.tabId);
        return;
      case "resizePane":
        this.layout.resize(intent.tabId, intent.splitId, intent.ratio);
        return;
      case "conversation": {
        // Only the box holding focus may clear the context, including one whose pane just closed.
        if (intent.intent.kind === "setChatInputFocus") {
          const { focused } = intent.intent;
          if (focused || this.#inputFocusOwner === intent.conversationId) {
            this.#inputFocusOwner = focused ? intent.conversationId : undefined;
            void this.env.commands.executeCommand("setContext", "omp.chatInputFocus", focused);
          }
          return;
        }
        const conversation = this.registry.get(intent.conversationId);
        if (!conversation) {
          this.logger.warn("Ignored an intent for an unknown conversation.");
          return;
        }
        if (intent.intent.kind === "focusPane") {
          if (this.registry.focused?.id !== conversation.id) {
            this.layout.focus(conversation.id);
            this.#inputFocusOwner = undefined;
            void this.env.commands.executeCommand("setContext", "omp.chatInputFocus", false);
          }
          return;
        }
        this.#dispatchConversationIntent(intent.intent, conversation);
        return;
      }
      // The editor theme reader answers theme requests through its own subscription.
      case "syntaxThemeRequest":
      case "pageUnloading":
        return;
    }
  }

  /**
   * Selects the next or previous tab, wrapping around at either end.
   *
   * @param step 1 for the next tab, -1 for the previous one
   */
  #stepTab(step: 1 | -1): void {
    const { tabs, selectedTabId } = this.layout.layout;
    const index = tabs.findIndex(({ id }) => id === selectedTabId);
    const target = tabs[(index + step + tabs.length) % tabs.length];
    if (target) {
      this.layout.select(target.id);
    }
  }

  /**
   * Splits a conversation and starts the fresh pane immediately.
   *
   * @param conversationId the pane being split
   * @param direction where the new pane appears
   */
  #split(conversationId: string, direction: "right" | "down"): void {
    const conversation = this.layout.split(conversationId, direction);
    if (conversation) {
      this.#start(conversation);
    }
  }

  /**
   * Closes one pane, using the tab's close rules when it is the only pane.
   *
   * @param conversationId the conversation to close
   * @returns resolves after confirmation and closing
   */
  async #closePane(conversationId: string): Promise<void> {
    const tab = this.layout.layout.tabs.find(({ root }) =>
      paneConversationIds(root).includes(conversationId),
    );
    if (tab) {
      await this.#closeTab(tab.id, conversationId);
    }
  }

  /**
   * Confirms and closes a tab or one of its panes.
   *
   * @param tabId the tab containing the conversations
   * @param conversationId limits closing to one pane when supplied
   * @returns resolves when closing finishes or is cancelled
   */
  async #closeTab(tabId: string, conversationId?: string): Promise<void> {
    const tab = this.layout.layout.tabs.find(({ id }) => id === tabId);
    if (!tab || this.#closing.has(tabId)) {
      return;
    }
    const ids = conversationId ? [conversationId] : paneConversationIds(tab.root);

    // One dialog covers the whole close operation, including every busy pane in a tab.
    const needsConfirmation = ids.some((id) => {
      const snapshot = this.registry.get(id)?.runtime.controller?.snapshot();
      const status = tabStatus(snapshot);
      const isConnected =
        snapshot?.connectionState === "ready" || snapshot?.connectionState === "streaming";

      return (
        status === "needs-you" || ((status === "running" || status === "paused") && isConnected)
      );
    });
    if (needsConfirmation) {
      this.#closing.add(tabId);
      let confirmed = false;
      try {
        // The translated label is only shown; the answer is matched by its stable id.
        const close = { id: "close", title: l10n.t("Close") };
        const choice = await this.env.window.showWarningMessage(
          l10n.t("An omp session is still working. Close it anyway?"),
          { modal: true },
          close,
        );
        confirmed = choice?.id === close.id;
      } finally {
        this.#closing.delete(tabId);
      }
      if (!confirmed) {
        return;
      }
    }

    // The layout disposes closed conversations and never leaves the strip empty.
    const replacement = conversationId
      ? this.layout.closePane(conversationId)
      : this.layout.close(tabId);
    if (replacement) {
      this.#start(replacement);
    }
  }

  /**
   * Starts a conversation's omp process, reporting a failure instead of rejecting without an owner.
   *
   * @param conversation the conversation that was just opened
   */
  #start(conversation: Conversation): void {
    void conversation.runtime.start().catch(() => {
      this.logger.error("Could not start omp in a new conversation.");
    });
  }

  /**
   * Runs one conversation's intent and reports a failed request back to the same conversation.
   *
   * @param intent the intent received from the webview
   * @param conversation the conversation the intent was sent for
   */
  #dispatchConversationIntent(intent: ConversationIntent, conversation: Conversation): void {
    // Remember the connection the intent was sent on, so a late failure can tell it was replaced.
    const controller = conversation.runtime.controller;
    // Detached view work must report failures instead of rejecting without an owner.
    void this.#handleIntent(intent, conversation).catch((error: unknown) => {
      this.logger.error(`Webview intent failed: ${intent.kind}`);
      switch (intent.kind) {
        case "requestMentions":
        case "validateMentionPaths":
        case "pickFiles":
        case "saveDroppedFiles":
        case "requestIssues":
        case "requestSessionTree":
        case "requestModels":
        case "requestSessionStats":
        case "requestContextBreakdown":
        case "requestSessions":
        case "deleteSession":
          this.chatView
            .bridge(conversation.id)
            .post({ kind: "requestFailed", requestId: intent.requestId });
          if (intent.kind === "deleteSession") {
            this.env.window.showErrorMessage(
              l10n.t(
                "{0}: could not delete the session — {1}",
                EXTENSION_DISPLAY_NAME,
                errorMessage(error),
              ),
            );
          }
          break;
        case "rewindToMessage":
          // The conversation did not change; say so instead of leaving the click unanswered,
          // unless its connection was closed or restarted meanwhile.
          if (controller && conversation.runtime.controller === controller) {
            this.env.window.showErrorMessage(
              l10n.t(
                "{0}: could not branch the conversation — {1}",
                EXTENSION_DISPLAY_NAME,
                errorMessage(error),
              ),
            );
          }
          break;
        case "navigateTree":
          // The conversation did not move; say so, unless its connection was replaced meanwhile.
          if (controller && conversation.runtime.controller === controller) {
            this.env.window.showErrorMessage(
              l10n.t(
                "{0}: could not move to that message — {1}",
                EXTENSION_DISPLAY_NAME,
                errorMessage(error),
              ),
            );
          }
          break;
        case "setPaused":
          // Nothing changed on screen; say so, unless the connection was replaced meanwhile.
          if (controller && conversation.runtime.controller === controller) {
            this.env.window.showErrorMessage(
              l10n.t(
                "{0}: could not pause or resume omp — {1}",
                EXTENSION_DISPLAY_NAME,
                errorMessage(error),
              ),
            );
          }
          break;
        case "goal":
          // The budget field goes back to omp's budget.
          if (intent.op === "budget") {
            this.chatView
              .bridge(conversation.id)
              .post({ kind: "requestFailed", requestId: intent.requestId });
          }

          // The popover closed with the click, so a refusal would go unnoticed; omp says why,
          // unless the connection was replaced meanwhile.
          if (controller && conversation.runtime.controller === controller) {
            this.env.window.showErrorMessage(
              l10n.t(
                "{0}: could not update the goal — {1}",
                EXTENSION_DISPLAY_NAME,
                errorMessage(error),
              ),
            );
          }
      }
    });
  }

  /**
   * Routes editor intents locally and session intents to their conversation.
   *
   * @param intent the intent received from the webview
   * @param conversation the conversation the intent was sent for
   * @returns resolves when the intent has been handled
   */
  async #handleIntent(intent: ConversationIntent, conversation: Conversation): Promise<void> {
    // Dismissing tips turns their setting off; the settings change then reaches every pane.
    if (intent.kind === "dismissTips") {
      await this.settingsEditor.set("tipsEnabled", false);
      return;
    }
    // The answer holds for every window, so it is not tied to the conversation.
    if (intent.kind === "openStarPage") {
      await this.starCard.open();
      return;
    }
    if (intent.kind === "snoozeStarCard") {
      await this.starCard.snooze();
      return;
    }
    if (intent.kind === "dismissStarCard") {
      await this.starCard.dismiss();
      return;
    }
    // Host commands use an allowlist and remain available when the CLI is down.
    if (intent.kind === "runHostCommand") {
      // The webview is untrusted: an inherited key such as "constructor" is not a command.
      if (!Object.hasOwn(HOST_COMMANDS, intent.command)) {
        this.logger.error(`Ignored unknown host command: ${String(intent.command)}`);
        return;
      }
      // A button acts on the conversation it sits in, not on the focused one. The webview is
      // untrusted, so only a text focus is passed on.
      const focus = typeof intent.focus === "string" ? [intent.focus] : [];
      await this.env.commands.executeCommand(
        HOST_COMMANDS[intent.command],
        conversation.id,
        ...focus,
      );
      return;
    }
    // File validation only needs the editor, so it also works while the CLI is down.
    if (intent.kind === "validateMentionPaths") {
      // The webview is untrusted: a malformed list fails the request instead of being guessed at.
      if (!Array.isArray(intent.paths) || intent.paths.some((path) => typeof path !== "string")) {
        throw new TypeError("validateMentionPaths expects a list of path strings.");
      }
      this.chatView.bridge(conversation.id).post({
        kind: "mentionPathResults",
        requestId: intent.requestId,
        paths: await conversation.editor.validateMentionPaths(intent.paths),
      });
      return;
    }
    // The file picker only needs the editor, so it also works while the CLI is down.
    if (intent.kind === "pickFiles") {
      const uris = await this.env.window.showOpenDialog({
        canSelectMany: true,
        defaultUri: this.env.Uri.file(conversation.workspace.workingFolder),
        openLabel: l10n.t("Attach"),
      });
      this.chatView.bridge(conversation.id).post({
        kind: "mentionPathResults",
        requestId: intent.requestId,
        paths: (uris ?? []).map((uri) => conversation.workspace.reference(uri.fsPath)),
      });
      return;
    }
    // Dropped files are saved with the session, so they need a session file but no CLI call.
    if (intent.kind === "saveDroppedFiles") {
      const session = conversation.runtime.controller?.snapshot().sessionState;
      // The webview is untrusted: it names no folder, and a malformed or oversized list is refused.
      // So is a request from a session the conversation left while the webview read the files.
      if (
        !session?.sessionFile ||
        session.sessionId !== intent.sessionId ||
        !areDroppedFiles(intent.files)
      ) {
        throw new TypeError(
          "saveDroppedFiles expects files within the limit and the open session.",
        );
      }
      this.chatView.bridge(conversation.id).post({
        kind: "mentionPathResults",
        requestId: intent.requestId,
        paths: await saveDroppedFiles(session.sessionFile, intent.files),
      });
      return;
    }
    // A session file is open in one tab only: another tab holding it is shown instead, and
    // the file stays reserved while this switch is still running.
    if (intent.kind === "switchSession") {
      if (this.layout.showOpenSession(intent.path, conversation.id)) {
        return;
      }
      const release = this.layout.claimSession(intent.path, conversation.id);
      try {
        await conversation.runtime.handleIntent(intent);
      } finally {
        release();
      }
      return;
    }
    if (intent.kind === "openSessionInNewTab") {
      if (!this.layout.showOpenSession(intent.path)) {
        this.#start(this.layout.open(intent.path));
      }
      return;
    }
    // Deleting asks first and answers with the new list, also when nothing was deleted.
    if (intent.kind === "deleteSession") {
      await this.#deleteSession(intent.path, conversation);
      // The runtime drops a list request without a connection, which would leave the picker
      // waiting for a reply, so a connection lost during the confirmation fails the request.
      if (!conversation.runtime.controller) {
        throw new SessionDeletionError(
          l10n.t("The omp connection closed before the list could be sent."),
        );
      }
      await conversation.runtime.handleIntent({
        kind: "requestSessions",
        requestId: intent.requestId,
      });
      return;
    }
    await conversation.runtime.handleIntent(intent);
  }

  /**
   * Deletes a saved session from disk after a modal confirmation. A session open in any pane
   * is refused, because its omp process may still be writing to it.
   *
   * @param path the session file the webview asked to delete
   * @param conversation the conversation whose session picker asked
   * @returns resolves once the session is deleted, or the deletion was refused or cancelled
   */
  async #deleteSession(path: unknown, conversation: Conversation): Promise<void> {
    // The webview is untrusted, so the path is checked here and again before anything is removed.
    const sessionFile = conversation.runtime.controller?.snapshot().sessionState?.sessionFile;
    if (typeof path !== "string" || !sessionFile) {
      throw new SessionDeletionError(
        l10n.t("deleteSession expects a session path while a session is open."),
      );
    }
    const title = (await readSessionHeader(path))?.title?.trim() || l10n.t("Untitled");
    const refuseOpenSession = (): boolean => {
      if (!this.layout.holdsSession(path)) {
        return false;
      }
      void this.env.window.showWarningMessage(
        l10n.t('The session "{0}" is open in a tab. Close it before deleting it.', title),
      );

      return true;
    };
    if (refuseOpenSession()) {
      return;
    }

    // Deleting cannot be undone, so it always waits for an explicit confirmation.
    const del = { id: "delete", title: l10n.t("Delete") };
    const choice = await this.env.window.showWarningMessage(
      l10n.t('Delete the session "{0}"?', title),
      {
        modal: true,
        detail: l10n.t(
          "The conversation and its files are removed from disk. This cannot be undone.",
        ),
      },
      del,
    );

    // A pane may have opened the session while the dialog was up, so ask again before removing.
    if (choice?.id === del.id && !refuseOpenSession()) {
      await new SessionRegistry().remove(path, sessionFile);
    }
  }

  /**
   * Deletes the conversation's current session from disk after a modal confirmation, once a
   * fresh session has replaced it, so omp never writes to a file that is gone.
   *
   * @param conversation the conversation whose session is deleted
   * @returns resolves once the session is deleted, or the deletion was cancelled or failed
   */
  async #deleteCurrentSession(conversation: Conversation): Promise<void> {
    // Without an open session there is nothing to delete.
    const { runtime } = conversation;
    const previous = runtime.controller?.snapshot().sessionState?.sessionFile;
    if (!previous) {
      this.env.window.showInformationMessage(l10n.t("No active omp session yet."));
      return;
    }

    // Deleting cannot be undone, so it always waits for an explicit confirmation.
    const title = (await readSessionHeader(previous))?.title?.trim() || l10n.t("Untitled");
    const del = { id: "delete", title: l10n.t("Delete") };
    const choice = await this.env.window.showWarningMessage(
      l10n.t('Delete the session "{0}" and start a new one?', title),
      {
        modal: true,
        detail: l10n.t(
          "The conversation and its files are removed from disk. This cannot be undone.",
        ),
      },
      del,
    );
    if (choice?.id !== del.id) {
      return;
    }

    // Move to a fresh session first; the old file is removed only once nothing holds it.
    try {
      await runtime.newSession();
      const current = runtime.controller?.snapshot().sessionState?.sessionFile;
      if (!current || current === previous || this.layout.holdsSession(previous)) {
        throw new SessionDeletionError("the session is still open");
      }
      await new SessionRegistry().remove(previous, current);
    } catch (error) {
      this.env.window.showErrorMessage(
        l10n.t(
          "{0}: could not delete the session — {1}",
          EXTENSION_DISPLAY_NAME,
          errorMessage(error),
        ),
      );
    }
  }

  /**
   * Fetches the CLI model catalog and applies the user's selection.
   *
   * @param conversation the conversation whose model changes
   * @returns resolves when the picker closes and any model change completes
   */
  async #pickModel(conversation: Conversation): Promise<void> {
    // Fetch the live catalog instead of maintaining a separate extension copy.
    const controller = conversation.runtime.controller;
    if (!controller) {
      this.env.window.showInformationMessage(l10n.t("No active omp session yet."));
      return;
    }
    const models = await controller.getAvailableModels();
    const picked = await this.env.window.showQuickPick(
      models.map((model) => ({
        label: model.name ?? model.id,
        description: model.provider,
        model,
      })),
      { placeHolder: l10n.t("Pick a model") },
    );
    if (!picked) {
      return;
    }
    await conversation.runtime.controller?.setModel(picked.model.provider, picked.model.id);
  }

  /**
   * Shows the thinking levels and applies the user's selection.
   *
   * @param conversation the conversation whose thinking level changes
   * @returns resolves when the picker closes and any level change completes
   */
  async #pickThinkingLevel(conversation: Conversation): Promise<void> {
    // Offer only the levels the current model accepts; a model without any gets a notice instead.
    const controller = conversation.runtime.controller;
    if (!controller) {
      return;
    }
    const sessionId = controller.snapshot().sessionState?.sessionId;
    const levels = offeredThinkingLevels(controller);
    if (levels.length === 0) {
      this.env.window.showInformationMessage(l10n.t("The current model has no thinking levels."));
      return;
    }
    const picked = await this.env.window.showQuickPick(thinkingLevelOptions(levels), {
      placeHolder: l10n.t("Pick a thinking level"),
    });
    if (!picked) {
      return;
    }

    // The session or its model can change while the picker is open, even on the same controller,
    // so apply only a level still offered to the session the picker opened for.
    if (
      conversation.runtime.controller !== controller ||
      controller.snapshot().sessionState?.sessionId !== sessionId ||
      !offeredThinkingLevels(controller).includes(picked.level)
    ) {
      return;
    }
    await controller.setThinkingLevel(picked.level);
  }

  /**
   * Attaches the active file, if any, and focuses the composer.
   *
   * @param conversation the conversation whose editor supplies the active file
   * @returns resolves when the composer focus has been requested
   */
  async #addFileToChat(conversation: Conversation): Promise<void> {
    // No active file still reveals the composer.
    const path = conversation.editor.activeFile();
    if (path) {
      this.#addFileChip(conversation.id, path);
    }
    await this.env.commands.executeCommand("omp.focusChatInput", conversation.id);
  }

  /**
   * Attaches the active selection, if any, and focuses the composer.
   *
   * @param conversation the conversation whose editor supplies the selection
   * @returns resolves when the composer focus has been requested
   */
  async #addSelectionToChat(conversation: Conversation): Promise<void> {
    // No selection still reveals the composer.
    const selection = conversation.editor.selection();
    if (selection) {
      this.#addSelectionChip(conversation.id, selection);
    }
    await this.env.commands.executeCommand("omp.focusChatInput", conversation.id);
  }

  /**
   * Attaches the selection or active file and focuses the composer.
   *
   * @param conversation the conversation whose editor supplies the context
   * @returns resolves when the composer focus has been requested
   */
  async #addToChat(conversation: Conversation): Promise<void> {
    // Prefer the selection; otherwise attach the active file if one exists.
    const selection = conversation.editor.selection();
    if (selection) {
      this.#addSelectionChip(conversation.id, selection);
    } else {
      const path = conversation.editor.activeFile();
      if (path) {
        this.#addFileChip(conversation.id, path);
      }
    }
    await this.env.commands.executeCommand("omp.focusChatInput", conversation.id);
  }

  /**
   * Posts an active file as a context chip.
   *
   * @param conversationId the conversation whose draft receives the chip
   * @param path the file path to attach
   */
  #addFileChip(conversationId: string, path: string): void {
    this.chatView
      .bridge(conversationId)
      .post({ kind: "addContextChip", chip: { kind: "openedFile", path } });
  }

  /**
   * Posts an editor selection as a context chip.
   *
   * @param conversationId the conversation whose draft receives the chip
   * @param selection the selected file and line range
   */
  #addSelectionChip(conversationId: string, selection: SelectionSnapshot): void {
    this.chatView.bridge(conversationId).post({
      kind: "addContextChip",
      chip: {
        kind: "selection",
        path: selection.path,
        startLine: selection.startLine,
        endLine: selection.endLine,
      },
    });
  }

  /**
   * Reveals the chat on a conversation's tab and requests focus for its composer.
   *
   * @param conversationId the conversation whose composer takes focus
   * @returns resolves when the focus request has been posted
   */
  async #focusChatInput(conversationId: string): Promise<void> {
    // Show the conversation's tab and the view before requesting focus inside the webview.
    this.layout.show(conversationId);
    await this.env.commands.executeCommand("omp.chat.focus");
    this.chatView.bridge(conversationId).post({ kind: "focusComposer" });
  }

  /**
   * Opens an extension terminal in a conversation's working folder.
   *
   * @param conversation the conversation whose working folder the terminal starts in
   */
  #runOmpInTerminal(conversation: Conversation): void {
    // VS Code does not expose a terminal's cwd, so create one with the current anchor.
    const terminal = this.env.window.createTerminal({
      name: EXTENSION_DISPLAY_NAME,
      cwd: conversation.workspace.workingFolder,
    });
    terminal.show();
    terminal.sendText("omp");
  }
}
