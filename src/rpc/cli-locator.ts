// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { execFile } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { MIN_CLI_VERSION, type CliLocatorPort, type CliSpec } from "../ports/cli";
import { CliNotFoundError } from "../protocol/errors";
import {
  CANDIDATE_SOURCE,
  candidatesFor,
  isOlderVersion,
  parseVersion,
  type CliCandidate,
} from "./cli-candidates";

const execFileAsync = promisify(execFile);
const VERSION_PROBE_TIMEOUT_MS = 5000;
const PACKAGE_PATH = ["node_modules", "@oh-my-pi", "pi-coding-agent"];

/**
 * Returns whether a path names an executable file.
 *
 * @param file the path to check
 * @returns whether the path is executable
 */
function executable(file: string): boolean {
  try {
    if (!statSync(file).isFile()) {
      return false;
    }
    accessSync(file, process.platform === "win32" ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// Resolve PATH ourselves rather than allowing Windows to search the working directory.
/**
 * Finds executable files of a command on PATH.
 *
 * @param name the command name
 * @param cwd the working directory for relative PATH entries
 * @returns matching executable paths
 */
function pathExecutables(name: string, cwd: string): string[] {
  const suffix = process.platform === "win32" && !path.extname(name) ? ".exe" : "";
  const entries = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  return entries.map((dir) => path.resolve(cwd, dir, name + suffix)).filter(executable);
}

/**
 * Resolves a command to an executable path.
 *
 * @param command the command to resolve
 * @param cwd the working directory
 * @returns the executable path, if found
 */
function resolveExecutable(command: string, cwd: string): string | undefined {
  if (path.isAbsolute(command) || command.includes("/") || command.includes("\\")) {
    const absolute = path.resolve(cwd, command);
    return executable(absolute) ? absolute : undefined;
  }
  return pathExecutables(command, cwd)[0];
}

/**
 * Resolves Bun's local binary and global package directories.
 *
 * @param cwd the working directory
 * @returns the Bun binary and global package roots
 */
function bunRoots(cwd: string): { bin: string; global: string } {
  const install = path.resolve(cwd, process.env.BUN_INSTALL || path.join(homedir(), ".bun"));
  return {
    bin: path.resolve(cwd, process.env.BUN_INSTALL_BIN || path.join(install, "bin")),
    global: path.resolve(
      cwd,
      process.env.BUN_INSTALL_GLOBAL_DIR || path.join(install, "install", "global"),
    ),
  };
}

// The package manifest, not a wrapper's contents, defines the entrypoint.
/**
 * Reads the omp entrypoint from Bun's global package manifest.
 *
 * @param globalRoot the global package root
 * @returns the entrypoint path when valid
 */
function bunEntry(globalRoot: string): string | undefined {
  const root = path.join(globalRoot, ...PACKAGE_PATH);
  try {
    const manifest: unknown = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    if (!manifest || typeof manifest !== "object" || !("bin" in manifest)) {
      return undefined;
    }
    const bin = manifest.bin;
    if (
      !bin ||
      typeof bin !== "object" ||
      !("omp" in bin) ||
      typeof bin.omp !== "string" ||
      !bin.omp
    ) {
      return undefined;
    }
    const entry = path.resolve(root, bin.omp);
    const relative = path.relative(root, entry);
    if (
      !relative ||
      relative.startsWith(`..${path.sep}`) ||
      relative === ".." ||
      path.isAbsolute(relative)
    ) {
      return undefined;
    }
    return statSync(entry).isFile() ? entry : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Returns whether two paths refer to the same directory.
 *
 * @param a the first directory path
 * @param b the second directory path
 * @returns whether the paths identify the same directory
 */
function sameDirectory(a: string, b: string): boolean {
  const left = path.resolve(a);
  const right = path.resolve(b);
  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/**
 * Probes a CLI command and returns its versioned invocation when supported.
 *
 * @param command the executable command
 * @param args arguments passed before the version flag
 * @param cwd the working directory for the probe
 * @returns the invocation when the command responds with a supported version
 */
async function probe(
  command: string,
  args: readonly string[],
  cwd: string,
): Promise<CliSpec | undefined> {
  try {
    const { stdout } = await execFileAsync(command, [...args, "--version"], {
      cwd,
      env: { ...process.env },
      timeout: VERSION_PROBE_TIMEOUT_MS,
      shell: false,
    });
    const version = parseVersion(stdout);
    return version ? { command, args, cwd, env: {}, version } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Probes the Bun runtime with a package entrypoint.
 *
 * @param entry the package entrypoint
 * @param cwd the working directory
 * @returns the invocation when Bun responds with a supported version
 */
async function bunInvocation(entry: string, cwd: string): Promise<CliSpec | undefined> {
  const bun = resolveExecutable("bun", cwd);
  return bun ? probe(bun, [entry], cwd) : undefined;
}

/**
 * Resolves an executable file, including Bun's Windows launcher.
 *
 * @param file the executable file path
 * @param cwd the working directory
 * @returns the invocation when the file is a supported CLI
 */
async function resolveFile(file: string, cwd: string): Promise<CliSpec | undefined> {
  // Bun's Windows launcher resolves its runtime again from the launch directory.
  if (
    process.platform === "win32" &&
    /\.exe$/i.test(file) &&
    existsSync(file.replace(/\.exe$/i, ".bunx"))
  ) {
    const roots = bunRoots(cwd);
    const entry = sameDirectory(path.dirname(file), roots.bin) ? bunEntry(roots.global) : undefined;
    if (!entry) {
      throw new CliNotFoundError(
        "Cannot safely associate the Bun launcher with its global package. Set BUN_INSTALL_BIN and BUN_INSTALL_GLOBAL_DIR to the matching directories, or select a standalone omp.exe or cli.ts entrypoint.",
      );
    }
    const spec = await bunInvocation(entry, cwd);
    if (!spec) {
      throw new CliNotFoundError(
        "Cannot launch the Bun global package. Ensure Bun is on PATH and the package is installed, or select a standalone omp.exe or cli.ts entrypoint.",
      );
    }
    return spec;
  }
  if (process.platform === "win32" && /\.(?:cmd|bat)$/i.test(file)) {
    return undefined;
  }
  return probe(file, [], cwd);
}

/**
 * Tries candidates in order until one resolves.
 * @param candidates ordered discovery candidates
 * @param resolve candidate resolver
 * @returns the first resolved invocation, if any
 */
export async function resolveFirstCandidate(
  candidates: readonly CliCandidate[],
  resolve: (candidate: CliCandidate) => Promise<CliSpec | undefined>,
): Promise<CliSpec | undefined> {
  for (const candidate of candidates) {
    const spec = await resolve(candidate);
    if (spec) {
      return spec;
    }
  }
  return undefined;
}

/** Locates and validates a shell-free omp invocation. */
export class ProcessCliLocatorAdapter implements CliLocatorPort {
  /**
   * Creates a locator over the current process environment.
   *
   * @param homeDir home directory searched for well-known install locations,
   * defaulting to the running user's; supplied so discovery can be tested
   * without depending on what that user has installed
   */
  constructor(private readonly homeDir: string = homedir()) {}

  /**
   * Resolves the configured path and installation fallbacks in precedence order.
   * @param cliPath configured executable or source entrypoint
   * @returns the validated invocation
   * @throws CliNotFoundError if discovery fails or a configured wrapper is unsupported
   */
  async locate(cliPath: string): Promise<CliSpec> {
    if (process.platform === "win32" && /\.(?:cmd|bat)$/i.test(cliPath)) {
      throw new CliNotFoundError(
        "Configured .cmd and .bat wrappers are not supported. Select an omp.exe executable or cli.ts source entrypoint instead.",
      );
    }
    const cwd = process.cwd();
    const candidates = candidatesFor({
      cliPathSetting: cliPath,
      homedir: this.homeDir,
      platform: process.platform,
    });
    const spec = await resolveFirstCandidate(candidates, async (candidate) => {
      if (candidate.source === CANDIDATE_SOURCE.BunSource) {
        const entry = bunEntry(bunRoots(cwd).global);
        return entry ? bunInvocation(entry, cwd) : undefined;
      }
      if (candidate.source === CANDIDATE_SOURCE.Setting && candidate.args.length) {
        const entry = path.resolve(cwd, candidate.args[0]!);
        return existsSync(entry) ? bunInvocation(entry, cwd) : undefined;
      }
      if (candidate.source === CANDIDATE_SOURCE.Path) {
        for (const file of pathExecutables("omp", cwd)) {
          const found = await resolveFile(file, cwd);
          if (found) {
            return found;
          }
        }
        return undefined;
      }
      const file = resolveExecutable(candidate.command, cwd);
      return file ? resolveFile(file, cwd) : undefined;
    });
    // A configured path is used alone, so name it when it fails.
    if (!spec) {
      throw cliPath
        ? new CliNotFoundError(
            `omp.cliPath "${cliPath}" is not a working omp CLI. Fix or clear the setting, then restart.`,
          )
        : new CliNotFoundError();
    }
    // Reject a CLI older than the supported baseline before it starts.
    if (isOlderVersion(spec.version, MIN_CLI_VERSION)) {
      throw new CliNotFoundError(
        `omp ${spec.version} is too old. Update to ${MIN_CLI_VERSION} or later with \`omp update --stable\`, then restart.`,
      );
    }
    return spec;
  }
}
