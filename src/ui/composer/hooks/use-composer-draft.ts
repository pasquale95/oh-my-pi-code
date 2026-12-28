// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { ComposerRestore, QueuedPrompt } from "../../../protocol/host-state";
import type { ImageContent, RpcAvailableSlashCommand } from "../../../protocol/omp";
import type { HostStore } from "../../state/store";
import { candidateMentionPaths } from "../../transcript/helpers/user-message";
import { runExtensionCommand, type LocalPicker } from "../helpers/extension-commands";
import { formatMention } from "../helpers/highlight-mentions";
import type { MessageInputHandle } from "../helpers/message-editor";

/**
 * Reads an image file as base64 content.
 *
 * @param file the pasted image file
 * @returns the image, or undefined when it cannot be read
 */
async function readImage(file: File): Promise<ImageContent | undefined> {
  const reader = new FileReader();

  return new Promise((resolve) => {
    reader.onload = () => {
      // The data URL prefix ends at the first comma; only the base64 body is sent.
      const result = typeof reader.result === "string" ? reader.result : "";
      const base64 = result.slice(result.indexOf(",") + 1);
      resolve({ type: "image", data: base64, mimeType: file.type });
    };
    reader.onerror = () => resolve(undefined);
    reader.readAsDataURL(file);
  });
}

/**
 * Appends attached files to a prompt as opened-file tags.
 *
 * Tags are skipped in slash-command arguments and for files the draft already references.
 *
 * @param trimmed the trimmed draft text
 * @param text the draft text, scanned for existing file references
 * @param attachedPaths the attached file paths
 * @returns the text to send
 */
function withAttachedFiles(
  trimmed: string,
  text: string,
  attachedPaths: readonly string[],
): string {
  const referencedPaths = new Set(candidateMentionPaths(text));
  const tags = trimmed.startsWith("/")
    ? []
    : attachedPaths
        .filter((path) => !referencedPaths.has(path))
        .map((path) => `<ide_opened_file>${path}</ide_opened_file>`);

  // A separate paragraph keeps carriers outside closing fences and indented code.
  return tags.length ? [trimmed, ...tags].filter(Boolean).join("\n\n") : trimmed;
}

/**
 * The composer's draft state and the actions over it.
 */
interface ComposerDraft {
  // The draft's text, kept as the single source the message box renders.
  readonly text: string;
  // Updates the draft's text.
  readonly setText: Dispatch<SetStateAction<string>>;
  // Images pasted into the draft, sent alongside the prompt.
  readonly images: readonly ImageContent[];
  // Workspace paths attached as file mentions.
  readonly attachedPaths: readonly string[];
  // Attaches a path to the draft, once.
  readonly attachFile: (path: string) => void;
  // Removes an attached path from the draft.
  readonly removeFile: (path: string) => void;
  // Removes a pasted image by its position.
  readonly removeImage: (index: number) => void;
  // Routes a paste into an image attachment or normal text.
  readonly onPaste: (event: ClipboardEvent<HTMLElement>) => void;
  // Sends the draft or returns the local picker the composer must open.
  readonly send: (steer?: boolean) => boolean | LocalPicker;
}

/**
 * Manages the composer draft, attachments and prompt submission.
 *
 * @param store the host store used for context and submission
 * @param inputRef the message box that shows the draft
 * @param isConnected whether submissions are available
 * @param pendingQueue queued follow-ups eligible for steering
 * @param availableCommands the commands live in the palette, for deferring to a user's own command
 * @param restore draft the host restored after branching, until the composer applies it
 * @param subagentId the subagent on screen, which receives sent text instead of the main session
 * @param topicId the side-question topic the composer talks to, which receives sent text instead
 *   of the main session and keeps the main draft and its attachments aside
 * @returns the draft state and actions
 */
export function useComposerDraft(
  store: HostStore,
  inputRef: RefObject<MessageInputHandle | null>,
  isConnected: boolean,
  pendingQueue: readonly QueuedPrompt[],
  availableCommands: readonly RpcAvailableSlashCommand[],
  restore?: ComposerRestore,
  subagentId?: string,
  topicId?: string,
): ComposerDraft {
  const [text, setText] = useState("");
  const [images, setImages] = useState<ImageContent[]>([]);
  const [attachedPaths, setAttachedPaths] = useState<readonly string[]>([]);
  // Restorations already applied by this mounted composer, so later snapshots cannot overwrite edits.
  const appliedRestores = useRef(new Set<string>());

  // The main chat, each subagent and each side-question topic keep their own text, so moving
  // between them loses none; the main draft keeps its attachments while a topic is open.
  const draftsByScope = useRef(new Map<string | undefined, string>());
  const scopeKey =
    topicId !== undefined
      ? `btw:${topicId}`
      : subagentId === undefined
        ? undefined
        : `subagent:${subagentId}`;
  const [scope, setScope] = useState(scopeKey);
  if (scope !== scopeKey) {
    draftsByScope.current.set(scope, text);
    setScope(scopeKey);
    setText(draftsByScope.current.get(scopeKey) ?? "");
  }
  // Callbacks that outlive this render read the draft shown now.
  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;

  // A branch hands the selected message back for editing exactly once per draft id.
  useEffect(() => {
    if (!restore || appliedRestores.current.has(restore.id)) {
      return;
    }
    appliedRestores.current.add(restore.id);
    setText(restore.text);
    setImages([...restore.images]);
    setAttachedPaths([]);
    store.sendIntent({
      kind: "composerRestoreApplied",
      sessionId: restore.sessionId,
      id: restore.id,
    });
  }, [store, restore]);

  // Insert editor context in the same form as a typed mention. A side question takes none, so
  // while a topic is open it joins the main draft kept aside.
  const insertMention = useCallback(
    (mention: string) => {
      const append = (previous: string) =>
        previous && !/\s$/.test(previous) ? `${previous} ${mention} ` : `${previous}${mention} `;
      if (scopeRef.current?.startsWith("btw:")) {
        draftsByScope.current.set(undefined, append(draftsByScope.current.get(undefined) ?? ""));
        return;
      }

      // An edit of the message box can be undone. While it is hidden or read-only, only the draft changes.
      const input = inputRef.current;
      const shown = input?.read().text ?? "";
      const next = append(shown);
      const isShown = input?.edit({
        from: shown.length,
        to: shown.length,
        insert: next.slice(shown.length),
        caret: next.length,
      });
      if (!isShown) {
        setText(append);
      }
    },
    [inputRef],
  );

  // A side question leaves its draft until omp accepts it, then clears it wherever it is kept now,
  // unless it was edited meanwhile.
  const clearSent = useCallback((key: string | undefined, sent: string) => {
    if (scopeRef.current === key) {
      setText((previous) => (previous.trim() === sent ? "" : previous));
    } else if (draftsByScope.current.get(key)?.trim() === sent) {
      draftsByScope.current.set(key, "");
    }
  }, []);

  useEffect(
    () =>
      store.onContextChip((chip) => {
        insertMention(
          formatMention(
            chip.kind === "selection"
              ? `${chip.path}:L${chip.startLine}-L${chip.endLine}`
              : chip.path,
          ),
        );
      }),
    [store, insertMention],
  );

  // Expose attachment actions without exposing their state setters.
  const attachFile = useCallback((path: string) => {
    setAttachedPaths((previous) => (previous.includes(path) ? previous : [...previous, path]));
  }, []);
  const removeFile = useCallback((path: string) => {
    setAttachedPaths((previous) => previous.filter((attachedPath) => attachedPath !== path));
  }, []);
  const removeImage = useCallback((index: number) => {
    setImages((previous) => previous.filter((_, imageIndex) => imageIndex !== index));
  }, []);

  // Read pasted images without inserting their clipboard filename.
  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLElement>) => {
      const file = Array.from(event.clipboardData?.items ?? [])
        .find((clipboardItem) => clipboardItem.type.startsWith("image/"))
        ?.getAsFile();
      // A subagent and a side question take text only, so a pasted image stays out of their draft.
      if (!file || subagentId !== undefined || topicId !== undefined) {
        return;
      }

      event.preventDefault();
      void readImage(file).then((image) => {
        if (image) {
          setImages((previous) => [...previous, image]);
        }
      });
    },
    [subagentId, topicId],
  );

  // Serialize only explicit attachments and preserve disconnected drafts.
  const send = useCallback(
    (steer = false): boolean | LocalPicker => {
      // Disconnection preserves the draft and blocks every submission route.
      if (!isConnected) {
        return false;
      }

      const trimmed = text.trim();

      // A subagent receives the text as typed; nothing sent from its view acts on the main session.
      if (subagentId !== undefined) {
        if (!trimmed) {
          return false;
        }
        store.sendIntent({ kind: "steerSubagent", text: trimmed, path: store.viewPath() });
        setText("");

        return true;
      }

      // A side question goes to its topic as typed; nothing sent from it acts on the main session.
      if (topicId !== undefined) {
        if (!trimmed) {
          return false;
        }
        void store.requestBtw(trimmed, topicId).then(
          () => clearSent(scopeKey, trimmed),
          () => {},
        );

        return true;
      }

      // Attached files ride along as opened-file tags.
      const wireText = withAttachedFiles(trimmed, text, attachedPaths);

      // Empty submit with follow-ups pending steers the oldest now — the
      // strip is the only feedback, there's no draft to clear.
      if (!trimmed) {
        const oldest = pendingQueue[0];
        if (oldest) {
          store.sendIntent({ kind: "steerQueuedPrompt", id: oldest.id });
        }

        return false;
      }

      // Commands the extension handles run here; /compact and every other command go to omp as prompts.
      const commandResult = runExtensionCommand(store, trimmed, availableCommands);
      // A command that leaves the session as it was clears only its own text.
      if (commandResult === "keepAttachments") {
        setText("");
        return true;
      }
      if (typeof commandResult === "string") {
        return commandResult;
      }
      // A started side question leaves the main draft's attachments and clears only its own text.
      if (commandResult instanceof Promise) {
        void commandResult.then(
          () => clearSent(undefined, trimmed),
          () => {},
        );
        return true;
      }
      if (!commandResult) {
        store.sendIntent({
          kind: "prompt",
          text: wireText,
          images: images.length > 0 ? images : undefined,
          ...(steer ? { steer: true } : {}),
        });
      }

      // A successful send clears the draft for the next one. Slash commands carry no attachments,
      // so the files wait for the next message.
      setText("");
      setImages([]);
      if (!trimmed.startsWith("/")) {
        setAttachedPaths([]);
      }

      return true;
    },
    [
      store,
      text,
      images,
      attachedPaths,
      pendingQueue,
      availableCommands,
      isConnected,
      subagentId,
      topicId,
      scopeKey,
      clearSent,
    ],
  );

  return {
    text,
    setText,
    images,
    attachedPaths,
    attachFile,
    removeFile,
    removeImage,
    onPaste,
    send,
  };
}
