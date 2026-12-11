// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ContainerMount } from "../protocol/container";

/**
 * The omp release the extension is built and tested against. An older omp
 * still starts, with a warning that recommends updating to this release.
 */
export const RECOMMENDED_CLI_VERSION = "19.4.11";

/**
 * A validated omp CLI invocation.
 */
export type CliSpec = {
  // Absolute executable path selected and version-probed during discovery.
  readonly command: string;
  // Arguments passed to the CLI process.
  readonly args: readonly string[];
  // Working directory supplied to the CLI process.
  readonly cwd: string;
  // Environment variables supplied to the CLI process.
  readonly env: Readonly<Record<string, string>>;
  // Version string reported by the located CLI.
  readonly version: string;
};

/**
 * Locates and validates an omp CLI installation.
 */
export interface CliLocatorPort {
  /**
   * Finds the omp CLI.
   *
   * @param cliPath configured executable or source entrypoint, or empty for discovery
   * @returns the resolved CLI spec
   * @throws CliNotFoundError when no candidate validates
   */
  locate(cliPath: string): Promise<CliSpec>;
}

/**
 * Runs omp's auth broker on the host so a container can use the host login.
 */
export interface AuthBrokerPort {
  /**
   * Starts the broker on first use and reuses it afterwards; concurrent calls share one start, and
   * a broker that exited is started again.
   *
   * @returns the loopback port the broker listens on and the bearer token that opens its API
   * @throws AuthBrokerError when the broker cannot start or rejects the token
   * @throws CliNotFoundError when the host has no omp
   */
  connect(): Promise<{ readonly port: number; readonly token: string }>;

  /**
   * Stops the broker.
   */
  dispose(): void;
}

/**
 * What the container launcher needs to start omp in a container.
 */
export type ContainerLaunchRequest = {
  // The runtime program or path, with `~` already expanded.
  readonly runtime: string;
  readonly image: string;
  readonly userMapping: "none" | "user" | "keep-id";
  // The host home folder, passed to the container as HOME.
  readonly home: string;
  readonly workingFolder: string;
  readonly mounts: readonly ContainerMount[];
  // The omp arguments, built by the caller without base args.
  readonly ompArgs: readonly string[];
  // The host auth broker the container reaches, when host credentials are on.
  readonly broker?: { readonly port: number; readonly token: string };
  // Cancels the launch when the tab goes away.
  readonly signal: AbortSignal;
  // The tab's conversation, stable across window reloads; the container is labelled with it.
  readonly conversationId: string;
};

/**
 * A created container, ready to be started as the omp process.
 */
export type ContainerLaunch = {
  // The container's name, as the runtime lists it.
  readonly name: string;
  // The invocation that starts the created container and attaches to it.
  readonly spec: CliSpec;
  /**
   * Removes the container in a detached process that outlives the extension host. Given the
   * process ID of the client attached to the container, it first waits a bounded time for that
   * client to exit.
   *
   * @param afterPid the attached client to wait for; the container is removed at once without one
   * @returns resolves once the runtime confirms the container is gone
   * @throws ContainerLaunchError when the runtime reports that the removal failed
   */
  remove(afterPid?: number): Promise<void>;
};

/**
 * Checks an image and creates a container that runs omp.
 */
export interface ContainerLauncherPort {
  /**
   * Checks the image's omp version, then creates the container.
   *
   * @param request the container to launch
   * @returns the start invocation and a way to remove the container
   * @throws ContainerLaunchError when the runtime, the image check or the create fails
   * @throws Error named AbortError when the request signal aborts; a container that was being created is removed
   */
  launch(request: ContainerLaunchRequest): Promise<ContainerLaunch>;
  /**
   * Lists every container labelled with a conversation, whatever its state, such as one a closed
   * window is still shutting down or removing.
   *
   * @param runtime the runtime program or path, with `~` already expanded
   * @param conversationId the tab's conversation
   * @param signal cancels the runtime command
   * @returns the container IDs, empty when none is left
   * @throws ContainerLaunchError when the runtime cannot list its containers
   * @throws the abort reason when the signal is cancelled
   */
  listConversationContainers(
    runtime: string,
    conversationId: string,
    signal: AbortSignal,
  ): Promise<readonly string[]>;
}
