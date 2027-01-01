// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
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
import { DROP_LIMITS_MB } from "../../../protocol/dropped-files";
import type { ComposerRestore, QueuedPrompt } from "../../../protocol/host-state";
import type { ImageContent, RpcAvailableSlashCommand } from "../../../protocol/omp";
import type { HostStore } from "../../state/store";
import { candidateMentionPaths } from "../../transcript/helpers/user-message";
import { runExtensionCommand, type LocalPicker } from "../helpers/extension-commands";
import { formatMention } from "../helpers/highlight-mentions";
import type { MessageInputHandle } from "../helpers/message-editor";
import { sortDroppedFiles } from "../helpers/sort-dropped-files";

/**
 * Reads an image file as base64 content.
 *
 * @param file the pasted or dropped image file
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
 * @param attachedPaths the attached file paths
 * @returns the text to send
 */
function withAttachedFiles(trimmed: string, attachedPaths: readonly string[]): string {
  const referencedPaths = new Set(candidateMentionPaths(trimmed));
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
  // Images pasted or dropped into the draft, sent alongside the prompt.
  readonly images: readonly ImageContent[];
  // Workspace paths attached as file mentions.
  readonly attachedPaths: readonly string[];
  // Attaches a path to the draft, once.
  readonly attachFile: (path: string) => void;
  // Removes an attached path from the draft.
  readonly removeFile: (path: string) => void;
  // Dropped files the agent gets as copies, saved only when the message is sent.
  readonly copies: readonly File[];
  // Attaches dropped files that fit the limits and says which files and folders it left out.
  readonly attachDropped: (files: readonly File[], folderNames: readonly string[]) => void;
  // Removes a dropped file from the draft.
  readonly removeCopy: (file: File) => void;
  // Why a file was not attached or the message was not sent, until the user acts on it.
  readonly notice: string | undefined;
  // Hides the notice.
  readonly dismissNotice: () => void;
  // Removes an image by its position.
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
  const [copies, setCopies] = useState<readonly File[]>([]);
  const [notice, setNotice] = useState<string>();
  // Size of dropped images still being read, so a second drop counts them too.
  const readingImageBytes = useRef(0);
  // Whether copies are being saved, so a second Enter does not send the message twice.
  const isSavingCopies = useRef(false);
  // The connection as it is now, for a send that had to wait for its copies.
  const isConnectedRef = useRef(isConnected);
  isConnectedRef.current = isConnected;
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
    setCopies([]);
    setNotice(undefined);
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

  const removeCopy = useCallback((file: File) => {
    setCopies((previous) => previous.filter((copy) => copy !== file));
  }, []);
  const dismissNotice = useCallback(() => setNotice(undefined), []);

  // Attach every dropped file that fits: images as pictures, all others as copies.
  const attachDropped = useCallback(
    (files: readonly File[], folderNames: readonly string[]) => {
      // Count what the draft already holds. Base64 takes four characters for three bytes.
      const {
        images: newImages,
        copies: newCopies,
        tooLarge,
      } = sortDroppedFiles(
        files,
        images.reduce(
          (total, { data }) => total + (data.length * 3) / 4,
          readingImageBytes.current,
        ),
        copies.reduce((total, { size }) => total + size, 0),
      );
      setCopies((previous) => [...previous, ...newCopies]);

      // Name everything that was left out.
      const problems = [
        ...(tooLarge.length > 0
          ? [
              l10n.t(
                "Too large to drop: {0}. One message takes {1} MB of files, and {2} MB of images with at most {3} MB each. Use + to attach the original file instead.",
                tooLarge.map(({ name }) => name).join(", "),
                DROP_LIMITS_MB.copies,
                DROP_LIMITS_MB.images,
                DROP_LIMITS_MB.image,
              ),
            ]
          : []),
        ...(folderNames.length > 0
          ? [l10n.t("Folders cannot be attached: {0}.", folderNames.join(", "))]
          : []),
      ];
      setNotice(problems.join(" ") || undefined);

      // Images travel inside the prompt, so they are read now.
      if (newImages.length === 0) {
        return;
      }
      const readingBytes = newImages.reduce((total, { size }) => total + size, 0);
      readingImageBytes.current += readingBytes;
      void Promise.all(newImages.map(readImage)).then((results) => {
        readingImageBytes.current -= readingBytes;
        setImages((previous) => [...previous, ...results.filter((image) => image !== undefined)]);
        const unread = newImages.filter((_, index) => results[index] === undefined);
        if (unread.length > 0) {
          // The same drop may already have named files that were left out.
          const problem = l10n.t("Could not read {0}.", unread.map(({ name }) => name).join(", "));
          setNotice((previous) => (previous ? `${previous} ${problem}` : problem));
        }
      });
    },
    [copies, images],
  );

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

  // Attached files ride along as opened-file tags.
  const sendPrompt = useCallback(
    (trimmed: string, paths: readonly string[], steer: boolean) => {
      store.sendIntent({
        kind: "prompt",
        text: withAttachedFiles(trimmed, paths),
        images: images.length > 0 ? images : undefined,
        ...(steer ? { steer: true } : {}),
      });
    },
    [store, images],
  );

  // Save the copies, then send the message with their paths. The draft stays until that worked.
  const sendWithCopies = useCallback(
    async (trimmed: string, steer: boolean) => {
      isSavingCopies.current = true;
      const sessionId = store.getSnapshot()?.sessionState?.sessionId;
      // A session change clears this draft, so its message and files must not reach the new session.
      const hasSessionChanged = () => store.getSnapshot()?.sessionState?.sessionId !== sessionId;
      try {
        if (sessionId === undefined) {
          throw new Error("There is no session to save the copies with.");
        }
        const files = await Promise.all(
          copies.map(async (file) => ({ name: file.name, data: await file.arrayBuffer() })),
        );
        if (hasSessionChanged()) {
          return;
        }
        const copyPaths = await store.saveDroppedFiles(files, sessionId);
        if (hasSessionChanged()) {
          return;
        }
        if (!isConnectedRef.current) {
          throw new Error("The connection closed while the copies were saved.");
        }
        sendPrompt(trimmed, [...attachedPaths, ...copyPaths], steer);

        // Clear only what was sent; the user may have added more meanwhile.
        clearSent(undefined, trimmed);
        setImages((previous) => previous.filter((image) => !images.includes(image)));
        setAttachedPaths((previous) => previous.filter((path) => !attachedPaths.includes(path)));
        setCopies((previous) => previous.filter((file) => !copies.includes(file)));
        setNotice(undefined);
      } catch {
        setNotice(l10n.t("Your message was not sent. Try again, or remove the dropped files."));
      } finally {
        isSavingCopies.current = false;
      }
    },
    [store, copies, images, attachedPaths, clearSent, sendPrompt],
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

      // Empty submit with follow-ups pending steers the oldest now — the
      // strip is the only feedback, there's no draft to clear.
      if (!trimmed) {
        const oldest = pendingQueue[0];
        if (oldest) {
          store.sendIntent({ kind: "steerQueuedPrompt", id: oldest.id });
        }

        return false;
      }

      // A dropped image still being read would miss this message and land in the next draft.
      // While copies are saved the message is already on its way, even if its chips were removed since.
      if (readingImageBytes.current > 0 || isSavingCopies.current) {
        return false;
      }

      // Dropped files get a path only once the host saved them. Slash commands leave them attached.
      if (copies.length > 0 && !trimmed.startsWith("/")) {
        void sendWithCopies(trimmed, steer);

        return true;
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
        sendPrompt(trimmed, attachedPaths, steer);
      }

      // A successful send clears the draft for the next one. Slash commands carry no attachments,
      // so the files wait for the next message.
      setText("");
      setImages([]);
      setNotice(undefined);
      if (!trimmed.startsWith("/")) {
        setAttachedPaths([]);
      }

      return true;
    },
    [
      store,
      text,
      attachedPaths,
      copies,
      sendPrompt,
      sendWithCopies,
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
    copies,
    attachDropped,
    removeCopy,
    notice,
    dismissNotice,
    removeImage,
    onPaste,
    send,
  };
}
