// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import os from "node:os";
import path from "node:path";

/**
 * Where a candidate comes from — drives resolution strategy in the locator.
 */
export const CANDIDATE_SOURCE = {
  Setting: "setting",
  Path: "path",
  WellKnownDir: "well-known-dir",
  BunSource: "bun-source",
} as const;

/**
 * Union of all valid candidate sources, derived from CANDIDATE_SOURCE.
 */
type CandidateSource = (typeof CANDIDATE_SOURCE)[keyof typeof CANDIDATE_SOURCE];

/**
 * One thing worth trying as the omp binary, before validation.
 */
export interface CliCandidate {
  // Names the executable or probe command to run.
  readonly command: string;
  // Supplies arguments required before the version probe.
  readonly args: readonly string[];
  // Records the resolution strategy for this candidate.
  readonly source: CandidateSource;
}

const WELL_KNOWN_DIRS_UNIX = [".local/bin", ".bun/bin"];
const WELL_KNOWN_DIRS_DARWIN_EXTRA = ["/opt/homebrew/bin", "/usr/local/bin"];

/**
 * Builds CLI candidates in resolution order without filesystem or process I/O.
 *
 * A configured executable or source entrypoint is the only candidate when
 * set, so a broken path is an error rather than a fallback. Otherwise, try
 * PATH, well-known install directories and the Bun global package entrypoint.
 *
 * @param options the resolution inputs (cliPathSetting, homedir, platform)
 * @returns the ordered candidates to try
 */
export function candidatesFor(options: {
  // Overrides the configured omp executable or source entrypoint.
  readonly cliPathSetting: string;
  // Supplies a home directory for well-known installation paths.
  readonly homedir?: string;
  // Selects platform-specific installation paths.
  readonly platform?: NodeJS.Platform;
}): readonly CliCandidate[] {
  const candidates: CliCandidate[] = [];
  const home = options.homedir ?? os.homedir();
  const platform = options.platform ?? process.platform;

  // Use omp.cliPath as either an executable or a Bun source entrypoint.
  // A leading ~ is expanded because no shell does it for us.
  if (options.cliPathSetting) {
    const setting = options.cliPathSetting.replace(/^~(?=$|[\\/])/, () => home);
    if (setting.endsWith("cli.ts")) {
      // If the user points to <omp_repo>/packages/coding-agent/src/cli.ts
      // we add it as candidate running under bun.
      return [{ command: "bun", args: [setting], source: CANDIDATE_SOURCE.Setting }];
    }
    // otherwise, we just use the binary.
    return [{ command: setting, args: [], source: CANDIDATE_SOURCE.Setting }];
  }

  // PATH is resolved to absolute executable paths by the locator.
  candidates.push({
    command: "omp",
    args: [],
    source: CANDIDATE_SOURCE.Path,
  });

  // Try to run "omp" from standard locations where it could be installed
  // and that may not be in PATH.
  for (const dir of WELL_KNOWN_DIRS_UNIX) {
    candidates.push({
      command: path.join(home, dir, "omp"),
      args: [],
      source: CANDIDATE_SOURCE.WellKnownDir,
    });
  }
  // If we are on macOS, add the extra well-known directories.
  if (platform === "darwin") {
    for (const dir of WELL_KNOWN_DIRS_DARWIN_EXTRA) {
      candidates.push({
        command: path.join(dir, "omp"),
        args: [],
        source: CANDIDATE_SOURCE.WellKnownDir,
      });
    }
  }
  // Windows standalone installations live under LOCALAPPDATA.
  if (platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local");
    candidates.push({
      command: path.join(localAppData, "omp", "omp.exe"),
      args: [],
      source: CANDIDATE_SOURCE.WellKnownDir,
    });
  }

  // The locator reads the global package's bin mapping.
  candidates.push({
    command: "bun",
    args: [],
    source: CANDIDATE_SOURCE.BunSource,
  });

  return candidates;
}

/**
 * Parses `omp/<semver>` out of a `--version` invocation's stdout.
 *
 * @param stdout the --version output text
 * @returns the parsed semver, or undefined if absent
 */
export function parseVersion(stdout: string): string | undefined {
  const match = stdout.match(/omp\/(\d+\.\d+\.\d+(?:-[\w.]+)?)/);

  return match?.[1];
}

/**
 * Tells whether a version is older than a minimum, comparing major.minor.patch.
 * A prerelease tag is ignored.
 *
 * @param version the version to check, e.g. "18.11.1"
 * @param minimum the oldest accepted version
 * @returns true when version is older than minimum
 */
export function isOlderVersion(version: string, minimum: string): boolean {
  const a = version.split(/[-+]/)[0]!.split(".").map(Number);
  const b = minimum.split(/[-+]/)[0]!.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (a[i]! !== b[i]!) {
      return a[i]! < b[i]!;
    }
  }
  return false;
}
