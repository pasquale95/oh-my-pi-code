// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useMemo, useSyncExternalStore, type ReactNode } from "react";
import type { ImageContent, RpcAvailableSlashCommand, WireMessage } from "../../../protocol/omp";
import { Icon } from "../../components/Icon/Icon";
import { ImageCard } from "../../components/ImageCard/ImageCard";
import { FileIcon } from "../../composer/FileIcon/FileIcon";
import { commandReference, fileReference, type Reference } from "../../composer/helpers/references";
import { useValidatedMentions } from "../../composer/hooks/use-validated-mentions";
import { hasFileIcons } from "../../helpers/file-icon";
import type { HostStore } from "../../state/store";
import { contentToText } from "../helpers/content-to-text";
import { handleMarkdownLink } from "../helpers/markdown-link";
import { copyText, formatTime } from "../helpers/message-meta";
import { attachedFilePaths, userMessageHtml } from "../helpers/user-message";
import { useSyntaxThemeRevision } from "../rendering/highlight";

const NO_COMMANDS: readonly RpcAvailableSlashCommand[] = [];
const subscribeNothing = (): (() => void) => () => {};

/**
 * Renders the user bubble's text. Confirmed files, issues, pull requests and
 * the command omp ran show as an icon and a short name in the text, and the
 * editor-context tags the composer bakes into prompts as a file and its snippet
 * instead of raw pseudo-XML — same wire text goes to the agent, this is
 * display-only. Markdown code remains literal. A click or Enter on a file is
 * delegated through its data attribute, and a trailing `#N` opens it at line N.
 *
 * @param text the Markdown source
 * @param confirmedPaths file references confirmed by the host
 * @param command the command omp ran for this message, if any
 * @param onOpenFile called with the mention's path and optional line
 * @returns the rendered bubble body
 */
function UserBubble({
  text,
  onOpenFile,
  confirmedPaths,
  command,
}: {
  text: string;
  onOpenFile?: (path: string, line?: number) => void;
  confirmedPaths: ReadonlySet<string>;
  command?: Reference;
}): ReactNode {
  // A theme change renders again so code takes the new colors, and so does the icon theme once it loads.
  const syntaxThemeRevision = useSyntaxThemeRevision();
  const iconsLoaded = hasFileIcons();
  const html = useMemo(
    () => userMessageHtml(text, confirmedPaths, command),
    [text, confirmedPaths, command, syntaxThemeRevision, iconsLoaded],
  );
  const openMention = (element: EventTarget) => {
    if (!onOpenFile) {
      return;
    }
    const target = (element as HTMLElement).closest("[data-mention]");
    const raw = target?.getAttribute("data-mention");
    if (!raw) {
      return;
    }

    // Suffix forms: `#16` (palette line pick) and `:L16-L20` (selection
    // mention the composer inserts). The line is always the start.
    const hash = /^(.*)#(\d+)$/.exec(raw);
    if (hash) {
      onOpenFile(hash[1] ?? raw, Number(hash[2]));

      return;
    }
    const range = /^(.*):L(\d+)(?:-L\d+)?$/.exec(raw);
    if (range) {
      onOpenFile(range[1] ?? raw, Number(range[2]));

      return;
    }
    onOpenFile(raw);
  };

  // biome-ignore lint: sanitized by renderMarkdown (marked + DOMPurify) before it ever reaches innerHTML
  return (
    <div
      className="omp-bubble-body"
      onClick={(event) => openMention(event.target)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          openMention(event.target);
        }
      }}
      dangerouslySetInnerHTML={html}
    />
  );
}

/**
 * Files attached to a user prompt: every distinct file of an
 * `<ide_opened_file>` tag that the text does not mention itself, rendered as
 * cards above the bubble's text — quiet gray rectangle, filename, hover
 * highlights only the border, click opens the file. The tags are dropped from
 * the text, so the card is their display. A card shows its filename when no
 * other file in the message shares it, and the full path otherwise.
 *
 * @param text the bubble's raw text
 * @param onOpenFile called with the card's path on click
 * @param children image cards rendered ahead of the file cards, if any
 * @param confirmedPaths file references confirmed by the host
 * @returns the rendered cards row, or nothing when no file is attached
 */
function AttachedFiles({
  text,
  onOpenFile,
  children,
  confirmedPaths,
}: {
  text: string;
  onOpenFile?: (path: string, line?: number) => void;
  children?: ReactNode;
  confirmedPaths: ReadonlySet<string>;
}): ReactNode {
  const files = useMemo(() => attachedFilePaths(text, confirmedPaths), [text, confirmedPaths]);
  const hasChildren = Array.isArray(children) ? children.length > 0 : children != null;
  if (files.length === 0 && !hasChildren) {
    return null;
  }

  return (
    <div className="omp-context-chips" aria-label={l10n.t("Attached files")}>
      {children}
      {files.map((path) => (
        <button
          type="button"
          className="omp-attach-card"
          key={path}
          title={path}
          onClick={() => onOpenFile?.(path)}
        >
          <FileIcon path={path} />
          <span className="omp-attach-card-name">
            {fileReference(path, path, confirmedPaths).label}
          </span>
        </button>
      ))}
    </div>
  );
}

/**
 * The user bubble's hover actions — copy, then the action that continues the
 * conversation from a saved message — with the timestamp held at the far end.
 *
 * @param text the message text to copy
 * @param timestamp the entry timestamp, or undefined
 * @param onBranch continues the conversation from this message, absent when it cannot be branched from
 * @param branchDisabled whether branching is unavailable right now
 * @param sender the agent that wrote the message, shown beside its time
 * @returns the meta row, or null when there is nothing to show
 */
function UserMeta({
  text,
  timestamp,
  onBranch,
  branchDisabled,
  sender,
}: {
  text: string;
  timestamp?: string;
  onBranch?: () => void;
  branchDisabled?: boolean;
  sender?: string;
}): ReactNode {
  const time = formatTime(timestamp);
  if (!time && !onBranch && !sender) {
    return null;
  }

  return (
    <div className="omp-message-meta">
      <span className="omp-message-actions">
        <button
          type="button"
          className="omp-icon-button"
          aria-label={l10n.t("Copy message")}
          title={l10n.t("Copy message")}
          onClick={() => copyText(text)}
        >
          <Icon name="copy" />
        </button>
        {onBranch ? (
          <button
            type="button"
            className="omp-icon-button"
            aria-label={l10n.t("Branch from this message")}
            title={l10n.t("Branch from this message: rewind here and edit it")}
            disabled={branchDisabled}
            onClick={onBranch}
          >
            <Icon name="git-branch" />
          </button>
        ) : null}
      </span>
      {sender || time ? (
        <span>
          {sender}
          {sender && time ? " - " : null}
          {time}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Renders a user message, including its editor context, image attachments,
 * file cards, and copy metadata.
 *
 * @param message the user message to render
 * @param timestamp the transcript entry's ISO timestamp
 * @param onOpenFile opens a referenced file in the editor
 * @param onBranch rewinds to this message, absent when it cannot be branched from
 * @param branchDisabled whether branching is unavailable right now
 * @param sender the agent that wrote this message, absent when the user wrote it
 * @param store host connection that confirms user file references and lists commands
 * @returns the rendered user message row
 */
export function UserMessage({
  message,
  timestamp,
  onOpenFile,
  onBranch,
  branchDisabled,
  sender,
  store,
}: {
  message: Extract<WireMessage, { role: "user" }>;
  timestamp?: string;
  onOpenFile?: (path: string, line?: number) => void;
  onBranch?: () => void;
  branchDisabled?: boolean;
  sender?: string;
  store?: HostStore;
}): ReactNode {
  const text = contentToText(message.content);
  // Restored history follows the same host confirmation as a newly sent prompt.
  const confirmedPaths = useValidatedMentions(text, store);
  // Text sent to a subagent never runs a command, so only the main session's commands count.
  const commands = useSyncExternalStore(store?.subscribe ?? subscribeNothing, () => {
    const snapshot = store?.getSnapshot();
    return snapshot?.subagentView ? NO_COMMANDS : (snapshot?.availableCommands ?? NO_COMMANDS);
  });
  const command = useMemo(() => commandReference(text, commands)?.reference, [text, commands]);
  const images =
    typeof message.content === "string"
      ? []
      : message.content.filter((part): part is ImageContent => part.type === "image");

  return (
    <div
      className="omp-message-row"
      data-role="user"
      onClick={(event) => handleMarkdownLink(event, onOpenFile)}
    >
      <UserMeta
        text={text}
        timestamp={timestamp}
        onBranch={onBranch}
        branchDisabled={branchDisabled}
        sender={sender}
      />
      <div className="omp-message-body">
        <AttachedFiles text={text} confirmedPaths={confirmedPaths} onOpenFile={onOpenFile}>
          {images.map((image, index) => (
            <ImageCard image={image} key={index} />
          ))}
        </AttachedFiles>
        <UserBubble
          text={text}
          confirmedPaths={confirmedPaths}
          command={command}
          onOpenFile={onOpenFile}
        />
      </div>
    </div>
  );
}
