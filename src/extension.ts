// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import { ConversationRegistry } from "./application/conversation-registry";
import { SavedChat } from "./application/saved-chat";
import { SessionRuntime } from "./application/session-runtime";
import { TabLayout } from "./application/tab-layout";
import { ChatInteractions } from "./ide/chat-interactions";
import { VscodeChatViewAdapter } from "./ide/chat-view";
import {
  FOLLOW_VSCODE,
  resolveDisplayLanguage,
  type DisplayLanguage,
} from "./ide/display-language";
import { VscodeEditorHostAdapter } from "./ide/editor-host";
import { EditorThemeInteractions } from "./ide/editor-theme";
import { buildHostToolHandler } from "./ide/host-tools";
import { buildHostUriHandler } from "./ide/host-uris";
import { NotificationInteractions } from "./ide/notification-interactions";
import { OutputChannelLoggerAdapter } from "./ide/output-channel-logger";
import { SettingsInteractions } from "./ide/settings-interactions";
import { VscodeSettingsPageAdapter } from "./ide/settings-page";
import { VscodeSettingsStoreAdapter } from "./ide/settings-store";
import { StarCardReminder } from "./ide/star-card-reminder";
import { ToolOutputDocuments } from "./ide/tool-output-documents";
import { VscodeEnv } from "./ide/vscode-env";
import { WorkspaceFoldersAdapter } from "./ide/workspace-folders";
import type { StartingFolder } from "./ports/workspace";
import { EXTENSION_DISPLAY_NAME } from "./protocol/branding";
import { errorMessage } from "./protocol/errors";
import { HostAuthBrokerAdapter } from "./rpc/auth-broker";
import { ProcessCliLocatorAdapter } from "./rpc/cli-locator";
import { ProcessContainerLauncherAdapter } from "./rpc/container-launcher";
import { SettingsEditor } from "./session/settings-editor";
import { allSettings, SETTINGS } from "./session/settings-registry";
import { SettingsRegistry } from "./session/settings-registry-runtime";

// The composition root builds the window services, restores or opens the saved tabs, connects
// each conversation to the chat view, and registers their disposables with VS Code. The trust
// gate keeps the CLI from starting in an untrusted workspace.

const CHAT_LAYOUT_KEY = "chatLayout";
const CHAT_VIEW_OPTIONS = { webviewOptions: { retainContextWhenHidden: true } };

/**
 * Activates the extension after workspace trust has been granted.
 *
 * @param context owns the extension's subscriptions
 */
export async function activate(context: vscode.ExtensionContext): Promise<void> {
  // Create a dedicated output channel before checking trust. Its messages are
  // available in the Output panel under the extension's display name, including
  // messages written while activation is deferred.
  const env = new VscodeEnv();
  const logger = new OutputChannelLoggerAdapter(env, EXTENSION_DISPLAY_NAME);
  context.subscriptions.push(logger);

  // Pick the language before any text is drawn. The setting has application scope, so a
  // workspace cannot choose it, and the catalogs are the extension's own files.
  const display = resolveDisplayLanguage(
    env.workspace.getConfiguration().get<string>(SETTINGS.language.key) ?? FOLLOW_VSCODE,
    env.env.language,
    env.l10n.bundle,
    (path) => readCatalog(join(context.extensionUri.fsPath, path)),
    allSettings().map((definition) => definition.key),
  );

  // Code outside src/ide translates through @vscode/l10n, so it gets the chosen bundle.
  if (display.bundle) {
    l10n.config({ contents: display.bundle });
  }

  // An agent that can run shell commands must not start before workspace trust.
  if (!env.workspace.isTrusted) {
    // Each registration returns a disposable. VS Code owns these through
    // context.subscriptions and unregisters them when the extension stops.
    // The hint explains why the statically contributed chat view is inactive;
    // the command opens trust settings, and the listener resumes activation.
    const hint = deferredHintView(env);
    context.subscriptions.push(
      hint,
      env.commands.registerCommand("omp.requestWorkspaceTrust", async () => {
        await env.commands.executeCommand("workbench.action.manageWorkspaceTrust");
      }),
      env.workspace.onDidGrantWorkspaceTrust(async () => {
        // VS Code allows one provider per view, so the hint makes room for the chat.
        const openView = hint.takeOpenView();
        hint.dispose();
        await activateTrusted(context, env, logger, display, openView);
      }),
    );

    return;
  }

  await activateTrusted(context, env, logger, display);
}

/**
 * Displays the trust requirement until activation can continue.
 *
 * @param env the VS Code API adapter
 * @returns a disposable that removes the notice's registration, and a way to take over the view that shows it
 */
function deferredHintView(env: VscodeEnv): vscode.Disposable & {
  takeOpenView: () => vscode.WebviewView | undefined;
} {
  let openView: vscode.WebviewView | undefined;
  let closeListener: vscode.Disposable | undefined;

  /** Forgets the open view and stops listening to it. */
  const forgetView = () => {
    closeListener?.dispose();
    closeListener = undefined;
    openView = undefined;
  };

  /** Provides a static trust notice until the workspace is trusted. */
  class HintProvider implements vscode.WebviewViewProvider {
    /**
     * Renders the trust notice in the chat view.
     *
     * @param view the webview being rendered
     */
    resolveWebviewView(view: vscode.WebviewView): void {
      // Remember the view until it closes, so the chat can take it over.
      forgetView();
      openView = view;
      closeListener = view.onDidDispose(forgetView);

      // A translation comes from a bundle the extension does not control, so it is escaped
      // before it enters the document, as the language attribute is in renderWebviewHtml.
      const notice = l10n
        .t(
          "{0} is disabled in untrusted workspaces. Grant workspace trust to continue.",
          EXTENSION_DISPLAY_NAME,
        )
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
      view.webview.options = {};
      view.webview.html = `<!DOCTYPE html><html>
        <body style="font-family: var(--vscode-font-family); padding: 16px; color: var(--vscode-foreground);">
          <p><strong>${notice}</strong></p>
        </body>
      </html>`;
    }
  }

  // Registering a provider does not render the view immediately: VS Code
  // calls resolveWebviewView when the user opens it. Disposing the registration
  // unregisters the provider; an already visible view does not disappear at once.
  // The chat can take over this view, so it is registered with the chat's options.
  const registration = env.window.registerWebviewViewProvider(
    "omp.chat",
    new HintProvider(),
    CHAT_VIEW_OPTIONS,
  );

  return {
    takeOpenView: () => {
      const view = openView;
      forgetView();

      return view;
    },
    dispose: () => {
      registration.dispose();
      forgetView();
    },
  };
}

/**
 * Reads one of the extension's translation catalogs.
 *
 * @param path absolute path of the JSON catalog
 * @returns its entries, or undefined when the file is missing or not a JSON object
 */
function readCatalog(path: string): Record<string, string> | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));

    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Picks the folder a new conversation starts in: the active editor's folder
 * so the agent begins where the user is working, else the first folder.
 *
 * @param env the VS Code API adapter
 * @returns the absolute starting folder and whether it is a `file:` folder, or undefined when no folder is open
 */
function startFolder(env: VscodeEnv): StartingFolder | undefined {
  const folder =
    (env.window.activeTextEditor
      ? env.workspace.getWorkspaceFolder?.(env.window.activeTextEditor.document.uri)
      : undefined) ?? env.workspace.workspaceFolders?.[0];

  return folder && { path: folder.uri.fsPath, isLocal: folder.uri.scheme === "file" };
}

/**
 * Wires activation-scoped services, restores or opens the saved tabs, and starts each
 * conversation's connection when auto-start is enabled.
 *
 * @param context owns the extension's subscriptions and saved selection
 * @param env the VS Code API adapter
 * @param logger the output channel logger
 * @param display the language the extension's views and messages use
 * @param openView the view that shows the trust notice, when it is open
 */
async function activateTrusted(
  context: vscode.ExtensionContext,
  env: VscodeEnv,
  logger: OutputChannelLoggerAdapter,
  display: DisplayLanguage,
  openView?: vscode.WebviewView,
): Promise<void> {
  // The window-level settings store reads from the startup folder and follows no
  // conversation, so one conversation's folder change never moves another's settings.
  const windowFolders = () => env.workspace.workspaceFolders?.map((folder) => folder.uri.fsPath);
  // Only `file:` folders are on this machine; a virtual folder's path can match a local one.
  const windowFolderKinds = () =>
    env.workspace.workspaceFolders?.map((folder) => ({
      path: folder.uri.fsPath,
      isLocal: folder.uri.scheme === "file",
    }));
  const settingsStore = new VscodeSettingsStoreAdapter(
    env,
    new WorkspaceFoldersAdapter(windowFolders, startFolder(env)?.path ?? homedir()),
  );
  const settings = new SettingsRegistry(settingsStore);
  const settingsEditor = new SettingsEditor(settings, settingsStore);
  const locator = new ProcessCliLocatorAdapter();
  // One broker per window serves the host login to its containers; it starts on first use.
  const authBroker = new HostAuthBrokerAdapter(
    locator,
    () => settings.get("cliPath"),
    logger.child("broker"),
  );
  const containerLauncher = new ProcessContainerLauncherAdapter(logger.child("container"));
  // Every tab of the window shares which older omp versions it already warned about.
  const warnedCliVersions = new Set<string>();

  // The saved layout and session files are one record, so tabs updating at once never overwrite
  // each other's entries.
  const saved = new SavedChat(context.workspaceState.get(CHAT_LAYOUT_KEY), async (record) => {
    try {
      await context.workspaceState.update(CHAT_LAYOUT_KEY, record);
    } catch (error) {
      logger.warn(`Could not save the chat layout: ${errorMessage(error)}`);
    }
  });

  // The chat view and tool-output documents live for the activation, not one
  // CLI process. A restart replaces a connection without replacing the visible webview.
  const toolOutputs = new ToolOutputDocuments(env);
  const chatView = new VscodeChatViewAdapter(
    env,
    context.extensionUri,
    settings.displaySettings(),
    display,
  );

  // Each conversation owns its tracker for the folder the agent runs in, so the CLI
  // working directory, agent paths and terminals agree within it; its editor,
  // notifications, log tag and runtime are its own too. Only the view is shared.
  const registry = new ConversationRegistry((id, splitFolder) => {
    // A split pane starts in the folder of the pane it splits; any other where the user works.
    const openFolder = splitFolder ?? startFolder(env);
    if (!openFolder) {
      logger.warn(
        `${EXTENSION_DISPLAY_NAME} started a conversation with no workspace folder open — falling back to ${homedir()}.`,
      );
    }
    const workspace = new WorkspaceFoldersAdapter(
      windowFolders,
      openFolder?.path ?? homedir(),
      windowFolderKinds,
      openFolder?.isLocal ?? true,
    );
    const editor = new VscodeEditorHostAdapter(env, workspace, toolOutputs);
    const conversationLogger = logger.child(id.slice(0, 6));
    const notifications = new NotificationInteractions(
      env,
      conversationLogger,
      settings,
      chatView,
      async (requestId) => {
        // Bring the conversation's tab on screen before the request is focused in it.
        layout.show(id);
        await chatView.reveal(id, requestId);
      },
    );
    // The selection port stores only this conversation's saved session path.
    const runtime = new SessionRuntime({
      locator,
      settings,
      workspace,
      editor,
      hostTools: buildHostToolHandler(editor),
      hostUris: buildHostUriHandler(env, workspace),
      notifier: {
        info: (message) => void env.window.showInformationMessage(message),
        warn: (message) => void env.window.showWarningMessage(message),
        error: (message) => void env.window.showErrorMessage(message),
      },
      onAttentionChange: (state) => notifications.update(state),
      logger: conversationLogger,
      chatView: chatView.bridge(id),
      selection: saved.selection(id),
      conversationId: id,
      containerLauncher,
      authBroker,
      warnedCliVersions,
      // omp records the microphone of the machine it runs on, which in a remote window is not the user's.
      isDictationAvailable: env.env.remoteName === undefined,
    });

    return {
      id,
      runtime,
      workspace,
      editor,
      dispose: () => {
        notifications.dispose();
        runtime.dispose();
      },
    };
  }, logger);

  // The layout decides which tab and pane, and so which conversation, is selected and focused.
  const layout = new TabLayout(
    registry,
    (value) => {
      chatView.post({ kind: "layout", layout: value });

      // Keybindings can give the only pane left its own meaning, such as hiding the view.
      const lastPane = value.tabs.length === 1 && value.tabs[0]!.root.kind === "conversation";
      void env.commands.executeCommand("setContext", "omp.lastPane", lastPane);
    },
    saved,
  );

  // Created before the chat interactions, so the page knows about the card before it draws the tabs.
  const starCard = new StarCardReminder(env, logger, context.globalState, chatView);

  // Register cleanup before starting: shutdown can happen while the CLI is
  // still being located, spawned, or connected. The subscriptions also keep
  // the view and commands alive when a connection fails and needs a retry.
  context.subscriptions.push(
    toolOutputs,
    authBroker,
    chatView,
    env.window.registerWebviewViewProvider("omp.chat", chatView, CHAT_VIEW_OPTIONS),
    registry,
    starCard,
    new SettingsInteractions(env, logger, settings, chatView, registry),
    new ChatInteractions(
      env,
      logger,
      registry,
      layout,
      chatView,
      context.extension.id,
      settingsEditor,
      starCard,
    ),
    new EditorThemeInteractions(env, logger, chatView),
    new VscodeSettingsPageAdapter(
      env,
      context.extensionUri,
      context.extension.packageJSON,
      settings,
      settingsEditor,
      logger.child("settings"),
      display,
    ),
  );

  // Automatic startup is activation-only; the restart command can start manually. A restored
  // window brings every pane of every saved tab back, a new window opens one fresh tab.
  const conversations = layout.restore();
  if (conversations.length === 0) {
    conversations.push(layout.open());
  }

  // VS Code never asks a new provider to fill a view that is already open.
  if (openView) {
    chatView.resolveWebviewView(openView);
  }

  // Start in the background: VS Code opens the view only after activation ends, and a
  // startup dialog keeps omp starting until the user answers it in that view.
  if (settings.get("autoStart")) {
    for (const { runtime } of conversations) {
      runtime.start().catch((error: unknown) => {
        logger.error(`omp startup failed: ${errorMessage(error)}`);
      });
    }
  }
}
