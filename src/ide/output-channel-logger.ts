// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type * as vscode from "vscode";
import type { LoggerPort } from "../ports/platform";
import type { VscodeEnv } from "./vscode-env";

/**
 * LoggerPort adapter backed by a vscode LogOutputChannel, with child loggers
 * that extend this one's `[prefix:]` tag.
 */
export class OutputChannelLoggerAdapter implements LoggerPort {
  private readonly channel: vscode.LogOutputChannel;

  /**
   * Creates the named log channel and stores the optional prefix.
   *
   * @param env the vscode facade used to create the channel
   * @param name the output channel name
   * @param prefix optional tag prefix prepended to messages
   */
  constructor(
    private readonly env: VscodeEnv,
    name: string,
    private readonly prefix?: string,
  ) {
    this.channel = env.window.createOutputChannel(name, { log: true });
  }

  /**
   * Derives a logger whose tag extends this one's prefix.
   *
   * @param name the child tag appended to the prefix chain
   * @returns a new prefixed logger sharing the same channel
   */
  child(name: string): LoggerPort {
    return new OutputChannelLoggerAdapter(
      this.env,
      this.channel.name,
      this.prefix ? `${this.prefix}:${name}` : name,
    );
  }

  /**
   * Prepends the accumulated prefix, if any.
   *
   * @param message the raw message
   * @returns the tagged message
   */
  private tag(message: string): string {
    return this.prefix ? `[${this.prefix}] ${message}` : message;
  }

  /**
   * Logs at trace level through the tagged channel.
   *
   * @param message the message to log
   * @param args extra values appended to the entry
   */
  trace(message: string, ...args: unknown[]): void {
    this.channel.trace(this.tag(message), ...args);
  }
  /**
   * Logs at debug level through the tagged channel.
   *
   * @param message the message to log
   * @param args extra values appended to the entry
   */
  debug(message: string, ...args: unknown[]): void {
    this.channel.debug(this.tag(message), ...args);
  }
  /**
   * Logs at info level through the tagged channel.
   *
   * @param message the message to log
   * @param args extra values appended to the entry
   */
  info(message: string, ...args: unknown[]): void {
    this.channel.info(this.tag(message), ...args);
  }
  /**
   * Logs at warn level through the tagged channel.
   *
   * @param message the message to log
   * @param args extra values appended to the entry
   */
  warn(message: string, ...args: unknown[]): void {
    this.channel.warn(this.tag(message), ...args);
  }
  /**
   * Logs at error level through the tagged channel.
   *
   * @param message the message to log
   * @param args extra values appended to the entry
   */
  error(message: string, ...args: unknown[]): void {
    this.channel.error(this.tag(message), ...args);
  }
  /**
   * Not part of the LoggerPort — a UI action (reveal the channel), not
   * a cross-cutting logging concern, so it stays on the concrete class
   * that omp.showLogs already holds a direct reference to rather than
   * leaking into every LoggerPort consumer across session/.
   */
  show(): void {
    this.channel.show();
  }

  /**
   * Disposes the underlying output channel.
   */
  dispose(): void {
    this.channel.dispose();
  }
}
