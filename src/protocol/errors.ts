// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * Renders a caught value as a human-readable message. A `catch` binding is
 * `unknown` — anything can be thrown, and a rejected promise may carry a
 * string or a plain object — so the non-Error case still needs a readable
 * form rather than "[object Object]" leaking into a log or a toast.
 *
 * @param error the caught value
 * @returns the Error's own message, or the value coerced to a string
 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * omp's text for a session switch it refused because none of the saved session's models can be
 * restored. omp sends it without an error code, in RPC replies and in startup stderr, and documents
 * that the current session stays active.
 */
export const SESSION_MODEL_UNAVAILABLE_RE =
  /^(?:error:\s*)?Could not restore model ([^\r\n]+)\r?$/im;

/**
 * Renders only the class name of a caught value. Diagnostic sites use it
 * where the message could quote user content: a stack trace embeds the
 * message, so neither is safe to log at those boundaries.
 *
 * @param error the caught value
 * @returns the Error's name, or the value's type for non-Error throws
 */
export function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

/**
 * Thrown when no supported omp invocation can be located and validated.
 * Surface: the chat's setup screen, with connect, settings and install guide actions.
 */
export class CliNotFoundError extends Error {
  /**
   * Creates an error for an unavailable CLI invocation.
   *
   * @param message the failure message
   */
  constructor(message = "omp CLI not found. Install omp or set omp.cliPath, then restart.") {
    super(message);
    this.name = "CliNotFoundError";
  }
}

/**
 * Thrown by rpc/stdio-transport.ts when the child process fails to start.
 * Surface: setup card + the last 50 stderr lines.
 */
export class CliLaunchError extends Error {
  /**
   * Creates an error for a CLI launch failure.
   *
   * @param message the failure message
   * @param stderrTail the recent CLI error output
   */
  constructor(
    message: string,
    readonly stderrTail: string,
  ) {
    super(message);
    this.name = "CliLaunchError";
  }
}

/**
 * Thrown by rpc/stdio-transport.ts when the child process exits before
 * the RPC protocol ever starts (no `ready` frame) because no model is
 * resolvable at all — no OAuth credential, no API key env var, no
 * configured model. Surface: an informational message directing the user
 * to configure omp separately, not the generic CliLaunchError treatment.
 */
export class NoModelsConfiguredError extends Error {
  /**
   * Creates an error for CLI startup with no configured model.
   *
   * @param stderrTail the recent CLI error output
   */
  constructor(readonly stderrTail: string) {
    super(
      "omp has no model configured — no OAuth credential and no API key environment variable found.",
    );
    this.name = "NoModelsConfiguredError";
  }
}

/**
 * Reports an oversized stdout line as a terminal protocol violation.
 * The transport logs the error and stops the CLI so normal exit recovery runs.
 */
export class RpcProtocolError extends Error {
  /**
   * Creates an error for a terminal RPC protocol violation.
   *
   * @param message the failure message
   */
  constructor(message: string) {
    super(message);
    this.name = "RpcProtocolError";
  }
}

/**
 * Thrown when an RPC command cannot complete or the CLI reports a failure.
 * Surface: toast.
 */
export class RpcCommandError extends Error {
  /**
   * Creates an error for an RPC command failure.
   *
   * @param code the CLI error code
   * @param message the failure message, if provided
   */
  constructor(
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "RpcCommandError";
  }
}

/**
 * Thrown when a session cannot be deleted: the request is malformed, targets a session that must
 * not be removed, or the files could not be removed.
 * Surface: error message naming the cause; the session stays on disk.
 */
export class SessionDeletionError extends Error {
  /**
   * Creates an error for a refused or failed session deletion.
   *
   * @param message the failure message
   */
  constructor(message: string) {
    super(message);
    this.name = "SessionDeletionError";
  }
}

/**
 * Thrown by ide/host-tools.ts when an ide_* tool call fails.
 * Surface: returned to the agent as isError, never shown as a UI failure.
 */
export class HostToolError extends Error {
  /**
   * Creates an error for a host tool failure.
   *
   * @param message the failure message
   */
  constructor(message: string) {
    super(message);
    this.name = "HostToolError";
  }
}

/**
 * Thrown by rpc/container-mounts.ts when a mount setting entry is not usable: a relative path, or a
 * path containing `:`. Surface: the start failure banner, naming the entry.
 */
export class ContainerMountError extends Error {
  /**
   * Creates an error for a rejected mount entry.
   *
   * @param message the failure message, naming the entry
   */
  constructor(message: string) {
    super(message);
    this.name = "ContainerMountError";
  }
}

/**
 * Thrown by rpc/container-launcher.ts when the container runtime cannot check the image, create
 * the container or finish the launch. Surface: the start failure banner, with the runtime's last
 * error output.
 */
export class ContainerLaunchError extends Error {
  /**
   * Creates an error for a failed container launch.
   *
   * @param message the failure message; never contains the broker token
   * @param stderrTail the recent runtime error output, empty when there is none
   */
  constructor(
    message: string,
    readonly stderrTail = "",
  ) {
    super(message);
    this.name = "ContainerLaunchError";
  }
}

/**
 * Thrown by rpc/auth-broker.ts when the host auth broker cannot be started or does not accept its
 * token. Surface: the start failure banner, with the broker's last error output.
 */
export class AuthBrokerError extends Error {
  /**
   * Creates an error for a failed broker start or token check.
   *
   * @param message the failure message; never contains the token
   * @param stderrTail the recent broker error output, empty when there is none
   */
  constructor(
    message: string,
    readonly stderrTail = "",
  ) {
    super(message);
    this.name = "AuthBrokerError";
  }
}

/**
 * Thrown by application/session-runtime.ts when container mode has no folder to run in: no folder
 * is open in the window, or the working folder does not exist. Surface: the start failure banner.
 */
export class ContainerFolderRequiredError extends Error {
  /**
   * Creates an error for a container start without a usable folder.
   *
   * @param message the failure message
   */
  constructor(message: string) {
    super(message);
    this.name = "ContainerFolderRequiredError";
  }
}

/**
 * Thrown by application/session-runtime.ts when container mode starts with no image set.
 * Surface: the start failure banner, naming the setting.
 */
export class ContainerImageMissingError extends Error {
  /**
   * Creates an error for a container start without an image.
   *
   * @param message the failure message
   */
  constructor(message: string) {
    super(message);
    this.name = "ContainerImageMissingError";
  }
}

/**
 * Thrown by application/session-runtime.ts when the folder a container session was recorded in
 * cannot be entered on the host or is not mounted at the same path in the container. Surface: the
 * restore fallback notice at startup, the start failure banner on restart.
 */
export class ContainerFolderNotMountedError extends Error {
  /**
   * Creates an error for a container session whose folder the container cannot see.
   *
   * @param message the failure message, naming the folder
   */
  constructor(message: string) {
    super(message);
    this.name = "ContainerFolderNotMountedError";
  }
}

/**
 * Thrown by application/session-runtime.ts when container mode would run in a folder that is not
 * on the host's file system, such as a virtual workspace folder. Surface: the start failure banner.
 */
export class ContainerFolderNotLocalError extends Error {
  /**
   * Creates an error for a container start in a folder that is not local.
   *
   * @param message the failure message, naming the folder
   */
  constructor(message: string) {
    super(message);
    this.name = "ContainerFolderNotLocalError";
  }
}

/**
 * Thrown by application/session-runtime.ts when the container a tab ran in is not confirmed gone
 * before its replacement launches, so two omp processes never write the same session. Surface:
 * the start failure banner and popup, naming the container.
 */
export class ContainerRemoveError extends Error {
  /**
   * Creates an error for a previous container that could not be removed.
   *
   * @param message the failure message, naming the container
   * @param stderrTail the recent runtime error output, empty when there is none
   */
  constructor(
    message: string,
    readonly stderrTail = "",
  ) {
    super(message);
    this.name = "ContainerRemoveError";
  }
}
