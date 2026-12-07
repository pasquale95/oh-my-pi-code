// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ContainerToggleState } from "../../app/helpers/container-toggle";

/** An inline piece of a tip that stands in for a placeholder of its sentence. */
export type TipToken =
  | {
      // A codicon the user can click, drawn like the button it names.
      kind: "icon";
      name: string;
    }
  | {
      // The context ring of the dock.
      kind: "ring";
    }
  | {
      // A keyboard shortcut, spelled for macOS and for every other system.
      kind: "key";
      mac: string;
      other: string;
    }
  | {
      // Text the user types, such as a command.
      kind: "code";
      text: string;
    };

/** One tip: how it is acted on, its sentence and the tokens that fill the sentence. */
export interface Tip {
  readonly id: string;
  // How the tip is acted on, which picks the card's icon: typing, a shortcut, or clicking a control.
  readonly kind: "type" | "key" | "click";
  // The translated sentence, with `{0}`, `{1}` ... where the tokens go.
  readonly text: () => string;
  readonly tokens: readonly TipToken[];
  // Whether the tip applies right now; absent means always.
  readonly when?: (container: ContainerToggleState) => boolean;
}

/**
 * Builds a keyboard shortcut token.
 *
 * @param mac the shortcut as macOS writes it
 * @param other the shortcut as Windows and Linux write it; the same as `mac` when omitted
 * @returns the key token
 */
const key = (mac: string, other: string = mac): TipToken => ({ kind: "key", mac, other });

/**
 * Builds a codicon button token.
 *
 * @param name the codicon name
 * @returns the icon token
 */
const icon = (name: string): TipToken => ({ kind: "icon", name });

/**
 * Builds a typed text token.
 *
 * @param text the text to type
 * @returns the code token
 */
const code = (text: string): TipToken => ({ kind: "code", text });

/** Every tip, in the order the carousel steps through them. */
const TIPS: readonly Tip[] = [
  {
    id: "mention",
    kind: "type",
    text: () => l10n.t("Type {0} to add a workspace file to your message."),
    tokens: [code("@")],
  },
  {
    id: "commands",
    kind: "type",
    text: () => l10n.t("Type {0} to open the commands and skills."),
    tokens: [code("/")],
  },
  {
    id: "hotkeys",
    kind: "type",
    text: () => l10n.t("Type {0} to see all the shortcuts of the extension."),
    tokens: [code("/hotkeys")],
  },
  {
    id: "models",
    kind: "type",
    text: () => l10n.t("Type {0} in the message box to switch the model."),
    tokens: [code("$")],
  },
  {
    id: "issues",
    kind: "type",
    text: () => l10n.t("Type {0} to refer to a GitHub issue or pull request."),
    tokens: [code("#")],
  },
  {
    id: "btw",
    kind: "type",
    text: () =>
      l10n.t(
        "Type {0} and a question to ask on the side. The agent keeps working, and {1} in the dock reopens your side questions.",
      ),
    tokens: [code("/btw"), icon("comment-discussion")],
  },
  {
    id: "subagent",
    kind: "click",
    text: () =>
      l10n.t(
        "Click a subagent in a Task card to read its conversation while the main agent keeps working.",
      ),
    tokens: [],
  },
  {
    id: "add-selection",
    kind: "key",
    text: () =>
      l10n.t("In an editor, press {0} to add the selection, or the whole file, to the chat."),
    tokens: [key("⌘L", "Ctrl+L")],
  },
  {
    id: "add-selection-menu",
    kind: "click",
    text: () => l10n.t("Right-click selected text and choose Add Selection to Chat."),
    tokens: [],
  },
  {
    id: "attach-file",
    kind: "click",
    text: () =>
      l10n.t("Click {0} in the dock to attach a file. It stays attached to later messages."),
    tokens: [icon("add")],
  },
  {
    id: "active-file",
    kind: "click",
    text: () =>
      l10n.t(
        "Click the file suggested above the message box to attach the active file. Nothing is sent until you attach it.",
      ),
    tokens: [],
  },
  {
    id: "open-path",
    kind: "click",
    text: () =>
      l10n.t("Click a file path in an answer to open it. A path like {0} opens at that line."),
    tokens: [code("src/app.ts#L55")],
  },
  {
    id: "new-session",
    kind: "click",
    text: () => l10n.t("Click {0} or press {1} in the message box to start a new session."),
    tokens: [icon("clear-all"), key("⌘L", "Ctrl+L")],
  },
  {
    id: "new-tab",
    kind: "click",
    text: () => l10n.t("Click {0} in the header or press {1} to open a new tab."),
    tokens: [icon("add"), key("⌘T", "Ctrl+T")],
  },
  {
    id: "split-right",
    kind: "click",
    text: () => l10n.t("Click {0} or press {1} to split the pane to the right."),
    tokens: [icon("split-horizontal"), key("⌘D", "Ctrl+D")],
  },
  {
    id: "split-down",
    kind: "click",
    text: () => l10n.t("Click {0} or press {1} to split the pane down."),
    tokens: [icon("split-vertical"), key("⌘⇧D", "Ctrl+⇧+D")],
  },
  {
    id: "focus-pane",
    kind: "key",
    text: () => l10n.t("Press {0}, {1}, {2} or {3} to move to the pane on that side."),
    tokens: [
      key("⌘Left", "Ctrl+Alt+Left"),
      key("⌘Right", "Ctrl+Alt+Right"),
      key("⌘Up", "Ctrl+Alt+Up"),
      key("⌘Down", "Ctrl+Alt+Down"),
    ],
  },
  {
    id: "switch-tab",
    kind: "key",
    text: () => l10n.t("Press {0} and {1} to switch between tabs."),
    tokens: [key("Ctrl+Tab"), key("Ctrl+⇧+Tab")],
  },
  {
    id: "close-pane",
    kind: "key",
    text: () => l10n.t("Press {0} to close the pane. It asks first if the pane is busy."),
    tokens: [key("⌘W", "Ctrl+W")],
  },
  {
    id: "resume",
    kind: "click",
    text: () => l10n.t("Click {0} or type {1} to continue an earlier session."),
    tokens: [icon("history"), code("/resume")],
  },
  {
    id: "resume-new-tab",
    kind: "key",
    text: () =>
      l10n.t("In the {0} list, press {1} on a highlighted session to open it in a new tab."),
    tokens: [code("/resume"), key("⌘Enter", "Ctrl+Enter")],
  },
  {
    id: "delete-session",
    kind: "click",
    text: () => l10n.t("In the {0} list, click {1} on a session to delete it."),
    tokens: [code("/resume"), icon("trash")],
  },
  {
    id: "rename",
    kind: "click",
    text: () => l10n.t("Click {0} next to the title to rename the session."),
    tokens: [icon("edit")],
  },
  {
    id: "branch",
    kind: "click",
    text: () => l10n.t("Hover one of your messages and click {0} to rewrite it on a new branch."),
    tokens: [icon("git-branch")],
  },
  {
    id: "tree",
    kind: "type",
    text: () => l10n.t("Type {0} to browse and switch the branches of a session."),
    tokens: [code("/tree")],
  },
  {
    id: "fork",
    kind: "type",
    text: () => l10n.t("Type {0} to copy the session and try another approach."),
    tokens: [code("/fork")],
  },
  {
    id: "compact",
    kind: "type",
    text: () => l10n.t("Type {0} to summarize a long session and free context."),
    tokens: [code("/compact")],
  },
  {
    id: "handoff",
    kind: "type",
    text: () => l10n.t("Type {0} to continue a long job with a fresh context."),
    tokens: [code("/handoff")],
  },
  {
    id: "steer",
    kind: "key",
    text: () =>
      l10n.t("While the agent works, {0} queues your message and {1} sends it right away."),
    tokens: [key("Enter"), key("⌘Enter", "Ctrl+Enter")],
  },
  {
    id: "stop",
    kind: "key",
    text: () => l10n.t("Press {0} to stop the current turn."),
    tokens: [key("Esc")],
  },
  {
    id: "focus-chat",
    kind: "key",
    text: () =>
      l10n.t("Press {0} to focus the chat from anywhere, and {1} to focus the message box."),
    tokens: [key("⌘Esc", "Ctrl+Alt+C"), key("⌘I", "Ctrl+I")],
  },
  {
    id: "recall",
    kind: "key",
    text: () => l10n.t("In an empty message box, press {0} to bring back earlier messages."),
    tokens: [key("↑")],
  },
  {
    id: "thinking-level",
    kind: "key",
    text: () => l10n.t("Press {0} or {1} to raise or lower the thinking level."),
    tokens: [key("Ctrl+⇧+Right"), key("Ctrl+⇧+Left")],
  },
  {
    id: "thinking-auto",
    kind: "key",
    text: () =>
      l10n.t("Press {0} to turn Auto thinking on or off, so omp picks a level for each message."),
    tokens: [key("Ctrl+⇧+Up")],
  },
  {
    id: "context",
    kind: "click",
    text: () =>
      l10n.t("After your first message, click {0} in the dock to see how full the context is."),
    tokens: [{ kind: "ring" }],
  },
  {
    id: "model-modes",
    kind: "click",
    text: () =>
      l10n.t("Click the model or Modes in the dock to pick another model or turn modes on."),
    tokens: [],
  },
  {
    id: "container-on",
    kind: "click",
    text: () => l10n.t("Click {0} in the pane header to run omp for this tab in a container."),
    tokens: [icon("package")],
    when: (container) => container.isVisible && !container.isEnabled,
  },
  {
    id: "container-off",
    kind: "click",
    text: () => l10n.t("Click {0} in the pane header to run omp on the host again."),
    tokens: [icon("terminal-bash")],
    when: (container) => container.isVisible && container.isEnabled,
  },
  {
    id: "skills",
    kind: "type",
    text: () =>
      l10n.t(
        "Type {0} to run one of your skills, and click {1} in the dock to see the skills in context.",
      ),
    tokens: [code("/skill:"), icon("zap")],
  },
];

/** The codicon that marks each kind of tip on its card. */
export const TIP_KIND_ICONS: Record<Tip["kind"], string> = {
  type: "terminal",
  key: "keyboard",
  click: "cursor",
};

/**
 * Picks the tips that apply to the pane right now.
 *
 * @param container the pane header container toggle's state
 * @returns the applicable tips in carousel order
 */
export function applicableTips(container: ContainerToggleState): readonly Tip[] {
  return TIPS.filter((tip) => tip.when?.(container) ?? true);
}
