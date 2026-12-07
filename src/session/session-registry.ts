// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { open, readdir, rm, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { SessionDeletionError } from "../protocol/errors";
import { isRecord } from "../protocol/json";

// The RPC protocol has no session-listing command, so enumerate sibling JSONL
// files beside get_state.sessionFile using omp's two-line header format.

/**
 * One listed session, summarized from its file header.
 */
export interface SessionSummary {
  // Absolute path to the saved session file.
  readonly path: string;
  // CLI session identifier read from the file header.
  readonly sessionId: string;
  // Display title, when the session has one.
  readonly title?: string;
  // Session creation timestamp, when present in the header.
  readonly startedAt?: string;
  // First non-empty line of the first user message, when the session has one.
  readonly firstMessage?: string;
  // File modification timestamp used to order sessions.
  readonly modifiedAt: string;
}

/**
 * Identity and display metadata read from a saved session.
 */
interface SessionHeader {
  // CLI session identifier stored in the session header.
  readonly sessionId?: string;
  // Working directory recorded by the CLI for this session.
  readonly cwd?: string;
  // Display title from the title record or session header.
  readonly title?: string;
  // Session creation timestamp from the session header.
  readonly startedAt?: string;
}

/**
 * Parses session metadata from the first two JSONL lines.
 *
 * omp can place a separate title record before the session header so title
 * edits do not rewrite the transcript. That record takes precedence over
 * the title stored in the session header; transcript records are not read.
 *
 * @param firstTwoLines the file's first two lines
 * @returns the parsed header fields, or undefined if no session line
 */
export function parseSessionHeader(firstTwoLines: readonly string[]): SessionHeader | undefined {
  let title: string | undefined;
  for (const line of firstTwoLines) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isRecord(parsed)) {
      continue;
    }

    if (parsed.type === "title" && typeof parsed.title === "string") {
      title = parsed.title;
      continue;
    }
    if (parsed.type === "session" && typeof parsed.id === "string") {
      return {
        sessionId: parsed.id,
        cwd: typeof parsed.cwd === "string" ? parsed.cwd : undefined,
        title: title ?? (typeof parsed.title === "string" ? parsed.title : undefined),
        startedAt: typeof parsed.timestamp === "string" ? parsed.timestamp : undefined,
      };
    }
  }

  return undefined;
}

/**
 * Reads a saved session's header without loading its transcript.
 *
 * @param path the saved session file
 * @returns the parsed header, or undefined when the file is unreadable or invalid
 */
export async function readSessionHeader(path: string): Promise<SessionHeader | undefined> {
  // A removed session is a stale selection, not a startup failure.
  const handle = await open(path, "r").catch(() => undefined);
  if (!handle) {
    return undefined;
  }

  // Only the first two lines identify the session, even for large transcripts.
  try {
    const buffer = Buffer.alloc(4096);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);

    return parseSessionHeader(buffer.toString("utf8", 0, bytesRead).split("\n", 2));
  } catch {
    return undefined;
  } finally {
    await handle.close();
  }
}

/**
 * What a saved session's transcript offers the picker beyond its header.
 */
interface TranscriptPreview {
  // Whether the transcript holds at least one conversation message.
  readonly hasMessage: boolean;
  // First non-empty line of the first user message with text.
  readonly firstMessage?: string;
}

// A preview is one row of the picker, so a long first line is cut before it crosses to the webview.
const MAX_PREVIEW_LENGTH = 200;

/**
 * Returns the first non-empty line of a user message's text.
 *
 * @param content the message content, either plain text or content parts
 * @returns the trimmed first line, or undefined when the message has no text
 */
function firstTextLine(content: unknown): string | undefined {
  // User content is either a plain string or a list of parts, of which only text counts.
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .map((part: unknown) =>
              isRecord(part) && part.type === "text" && typeof part.text === "string"
                ? part.text
                : "",
            )
            .join("\n")
        : "";

  // Skip leading blank lines so the preview starts with what the user wrote.
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed) {
      return trimmed.slice(0, MAX_PREVIEW_LENGTH);
    }
  }

  return undefined;
}

/**
 * Reads a saved session up to its first user message with text.
 *
 * @param path the saved session file
 * @returns whether a message exists and the first user line, empty when the file is unreadable
 */
async function readTranscriptPreview(path: string): Promise<TranscriptPreview> {
  // A file removed since the directory listing has nothing to resume.
  const handle = await open(path, "r").catch(() => undefined);
  if (!handle) {
    return { hasMessage: false };
  }

  // Stop at the first user message with text, which sits near the top of any session that has one.
  let hasMessage = false;
  try {
    for await (const line of handle.readLines()) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isRecord(parsed) || parsed.type !== "message" || !isRecord(parsed.message)) {
        continue;
      }
      hasMessage = true;
      const firstMessage =
        parsed.message.role === "user" ? firstTextLine(parsed.message.content) : undefined;
      if (firstMessage) {
        return { hasMessage, firstMessage };
      }
    }

    return { hasMessage };
  } catch {
    return { hasMessage };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/**
 * Enumerates and summarizes the CLI's session files on disk.
 */
export class SessionRegistry {
  /**
   * Lists every sibling `.jsonl` in the same directory as `sessionFile`,
   * with the active session first and the rest ordered by modification time.
   * Files without a valid session header are omitted, and so are other sessions
   * with neither a title nor a message, since there is nothing in them to resume.
   * Each transcript is read only up to its first user message, for the preview.
   *
   * Creation time and then path break modification-time ties.
   *
   * @param sessionFile the currently active session file
   * @returns the active session followed by its most recently modified siblings
   */
  async list(sessionFile: string): Promise<readonly SessionSummary[]> {
    const dir = dirname(sessionFile);
    const entries = await readdir(dir).catch(() => []);
    const jsonlFiles = entries.filter((name) => name.endsWith(".jsonl"));

    // Read each sibling's two-line header and its modification time; a
    // file that yields no session header, or that vanished since the
    // directory listing, is skipped rather than shown with placeholders.
    const summaries: SessionSummary[] = [];
    for (const name of jsonlFiles) {
      const path = join(dir, name);
      const header = await readSessionHeader(path);
      const metadata = await stat(path).catch(() => undefined);
      if (!header?.sessionId || !metadata) {
        continue;
      }
      const preview = await readTranscriptPreview(path);
      if (path !== sessionFile && !header.title?.trim() && !preview.hasMessage) {
        continue;
      }
      summaries.push({
        path,
        sessionId: header.sessionId,
        title: header.title,
        startedAt: header.startedAt,
        firstMessage: preview.firstMessage,
        modifiedAt: new Date(metadata.mtimeMs).toISOString(),
      });
    }

    // Keep the active session first; order the remaining sessions by recency.
    return summaries.sort(
      (a, b) =>
        Number(b.path === sessionFile) - Number(a.path === sessionFile) ||
        Date.parse(b.modifiedAt) - Date.parse(a.modifiedAt) ||
        (b.startedAt ?? "").localeCompare(a.startedAt ?? "") ||
        b.path.localeCompare(a.path),
    );
  }

  /**
   * Deletes a session the same way omp's own delete does: its transcript file,
   * the artifacts folder named after it, and its backups. Only another session
   * beside `sessionFile` can be deleted, because the path comes from the webview.
   * The transcript goes last, so a session whose files could not all be removed is
   * still listed.
   *
   * @param path the session file to delete
   * @param sessionFile the currently active session file, which is never deleted
   * @returns resolves once the session and its files are gone
   * @throws SessionDeletionError when the path is not another session beside `sessionFile`
   */
  async remove(path: string, sessionFile: string): Promise<void> {
    // Refuse anything that is not a valid sibling session file, such as a path that climbs out.
    const target = resolve(path);
    const dir = dirname(resolve(sessionFile));
    if (
      !target.endsWith(".jsonl") ||
      dirname(target) !== dir ||
      target === resolve(sessionFile) ||
      !(await readSessionHeader(target))?.sessionId
    ) {
      throw new SessionDeletionError(
        l10n.t("Only another session in the current session folder can be deleted."),
      );
    }

    // Remove the artifacts and backups first, then the transcript that lists the session.
    await rm(target.slice(0, -".jsonl".length), { recursive: true, force: true });
    const name = basename(target);
    for (const entry of await readdir(dir)) {
      if (entry.startsWith(`${name}.`) && entry.endsWith(".bak")) {
        await rm(join(dir, entry), { force: true });
      }
    }
    await rm(target);
  }
}
