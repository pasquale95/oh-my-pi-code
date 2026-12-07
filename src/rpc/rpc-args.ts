// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * Everything needed to construct the omp --mode rpc-ui argv, independent of
 * how the binary itself was resolved. Kept separate from CliLocatorPort: that
 * port's job is "where is the binary", not "how do we invoke it for this
 * window".
 */
interface RpcLaunchOptions {
  // Sets the CLI working directory with --cwd.
  readonly primaryFolder: string;
  // Adds workspace roots with --add-dir, including the launch folder for resume.
  readonly additionalFolders?: readonly string[];
  // Selects a saved session for the CLI to resume.
  readonly resumeSessionFile?: string;
  // Sets the folder omp stores its sessions in with --session-dir.
  readonly sessionDir?: string;
  // Appends user-configured CLI arguments.
  readonly additionalArgs?: readonly string[];
}

/**
 * Builds the full argv for `omp --mode rpc-ui ...` on top of a resolved
 * CLI's own base args (e.g. a `bun <cli.ts>` source-checkout invocation). One
 * child per window: primaryFolder is `--cwd`, and supplied workspace roots
 * are separate `--add-dir` arguments.
 *
 * @param baseArgs the resolved CLI's own args, placed before the rpc flags
 * @param options the launch options for this window
 * @returns the full child process argv
 */
export function buildRpcArgs(
  baseArgs: readonly string[],
  options: RpcLaunchOptions,
): readonly string[] {
  const args: string[] = [...baseArgs, "--mode", "rpc-ui", "--cwd", options.primaryFolder];

  // keep the sessions of this launch in a dedicated folder, if requested.
  if (options.sessionDir) {
    args.push("--session-dir", options.sessionDir);
  }

  // allow "omp" to reach multiple dirs (useful when running in a VSCode multi-root workspace)
  for (const folder of options.additionalFolders ?? []) {
    args.push("--add-dir", folder);
  }

  // allow "omp" to resume a previous session, if requested.
  if (options.resumeSessionFile) {
    args.push("--resume", options.resumeSessionFile);
  }

  // add all the args that the user set in the settings.
  args.push(...(options.additionalArgs ?? []));

  return args;
}

/**
 * Color-killing env overrides for the omp child process. The child's stdout
 * must stay pure ndJSON — one stray ANSI escape corrupts frame framing — and
 * its stderr should stay readable in logs. Inheriting the rest of the
 * environment is the transport's job (stdio-transport.ts spreads process.env
 * under these). NO_COLOR is the no-color.org standard; FORCE_COLOR=0 is what
 * the chalk/picocolors ecosystem checks.
 *
 * @returns the override env vars to merge over the inherited environment
 */
export function getNoColorEnvVars(): Readonly<Record<string, string>> {
  return {
    NO_COLOR: "1",
    FORCE_COLOR: "0",
  };
}
