// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { randomUUID } from "node:crypto";
import type { EditorHostPort } from "../ports/editor";
import type { LoggerPort } from "../ports/platform";
import type { StartingFolder, WorkspacePort } from "../ports/workspace";
import type { Disposable } from "../protocol/omp";
import type { SessionRuntime } from "./session-runtime";

/**
 * One independent omp conversation: its own runtime, working folder and editor.
 * Disposing it releases everything the conversation owns.
 */
export interface Conversation extends Disposable {
  // Host-made identity that lives as long as the conversation; not omp's session id.
  readonly id: string;
  // Owns the CLI process and session of this conversation.
  readonly runtime: SessionRuntime;
  // The folder this conversation's agent runs in.
  readonly workspace: WorkspacePort;
  // Editor context resolved against this conversation's working folder.
  readonly editor: EditorHostPort;
}

/**
 * Owns the open conversations in creation order and which one is focused.
 */
export class ConversationRegistry implements Disposable {
  readonly #conversations = new Map<string, Conversation>();
  #focusedId: string | undefined;

  /**
   * Creates an empty registry.
   *
   * @param build makes one conversation for an id and the folder it starts in, if one is chosen;
   *   the registry takes ownership of it
   * @param logger records conversation creation and closing
   */
  constructor(
    private readonly build: (id: string, folder?: StartingFolder) => Conversation,
    private readonly logger: LoggerPort,
  ) {}

  /**
   * The conversation that commands without an explicit id act on.
   *
   * @returns the focused conversation, or undefined when none is open
   */
  get focused(): Conversation | undefined {
    return this.#focusedId === undefined ? undefined : this.#conversations.get(this.#focusedId);
  }

  /**
   * Builds and registers a conversation without focusing it.
   *
   * @param id identity for the new conversation; a random UUID when omitted
   * @param folder the folder the conversation starts in, such as the one of the pane it was split
   *   from; the factory picks one when omitted
   * @returns the new conversation
   */
  create(id: string = randomUUID(), folder?: StartingFolder): Conversation {
    // Two conversations must never share an identity.
    if (this.#conversations.has(id)) {
      throw new Error(`Conversation ${id} already exists`);
    }
    const conversation = this.build(id, folder);
    this.#conversations.set(id, conversation);
    this.logger.info(`conversation created ${id.slice(0, 6)}`);

    return conversation;
  }

  /**
   * Looks up one conversation.
   *
   * @param id the conversation identity
   * @returns the conversation, or undefined when it is not open
   */
  get(id: string): Conversation | undefined {
    return this.#conversations.get(id);
  }

  /**
   * Lists the open conversations.
   *
   * @returns the conversations in creation order
   */
  all(): readonly Conversation[] {
    return [...this.#conversations.values()];
  }

  /**
   * Makes a conversation the target of commands without an explicit id.
   *
   * @param id the conversation identity; an unknown id changes nothing
   */
  focus(id: string): void {
    if (this.#conversations.has(id)) {
      this.#focusedId = id;
    }
  }

  /**
   * Disposes and removes a conversation. Closing the focused one leaves nothing
   * focused; the caller picks the next.
   *
   * @param id the conversation identity; an unknown id changes nothing
   */
  close(id: string): void {
    const conversation = this.#conversations.get(id);
    if (!conversation) {
      return;
    }
    if (this.#focusedId === id) {
      this.#focusedId = undefined;
    }
    this.#conversations.delete(id);
    conversation.dispose();
    this.logger.info(`conversation closed ${id.slice(0, 6)}`);
  }

  /**
   * Disposes every open conversation.
   */
  dispose(): void {
    for (const conversation of this.#conversations.values()) {
      conversation.dispose();
    }
    this.#conversations.clear();
    this.#focusedId = undefined;
  }
}
