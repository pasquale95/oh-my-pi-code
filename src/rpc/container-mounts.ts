// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import type { SettingLevels } from "../ports/settings";
import type { ContainerMount } from "../protocol/container";
import { ContainerMountError } from "../protocol/errors";

/** The named volume that keeps omp's own state (`~/.omp`) between container runs. */
export const CONTAINER_STATE_VOLUME = "omp-container-state";

const SESSIONS_SUBPATH = join(".omp", "agent", "container", "sessions");

interface ResolveMountsInput {
  readonly home: string;
  readonly workspaceFolders: readonly string[];
  readonly sessionDir: string;
  readonly globalMounts: readonly string[];
  // The project mount values per level, working folder first.
  readonly projectMounts: SettingLevels<readonly string[]>;
  // Tells whether a host path exists; a real filesystem check by default.
  readonly exists?: (path: string) => Promise<boolean>;
  // Adds the shared SELinux relabel flag to the automatic binds.
  readonly relabel?: boolean;
}

/**
 * Parses one mount setting entry, `<path>` or `<path>:<flags>`.
 *
 * @param entry the setting entry
 * @param home the host home folder that `~` expands to
 * @returns the absolute host path and the flags (`["ro"]` when none are given)
 * @throws ContainerMountError when the path is relative or contains `:`
 */
export function parseMountEntry(
  entry: string,
  home: string,
): { hostPath: string; flags: readonly string[] } {
  // The entry has at most one `:`, which separates the path from the flags.
  const colon = entry.indexOf(":");
  const rawPath = colon < 0 ? entry : entry.slice(0, colon);
  const rawFlags = colon < 0 ? undefined : entry.slice(colon + 1);
  if (rawFlags?.includes(":")) {
    throw new ContainerMountError(
      l10n.t("The mount entry `{0}` contains `:` in its path, which is not supported.", entry),
    );
  }

  // Expand `~` and require an absolute path.
  const expanded =
    rawPath === "~" || rawPath.startsWith("~/") ? join(home, rawPath.slice(1)) : rawPath;
  if (!isAbsolute(expanded)) {
    throw new ContainerMountError(
      l10n.t("The mount entry `{0}` must be an absolute path or start with `~/`.", entry),
    );
  }

  // User flags replace the read-only default and pass through unchanged.
  return {
    hostPath: resolve(expanded),
    flags: rawFlags === undefined ? ["ro"] : rawFlags.split(","),
  };
}

/**
 * Turns the automatic, state, global and project mount rules into the final mount list.
 *
 * @param input the folders, session folder and setting values to merge
 * @returns the mounts keyed by container path, project over global over automatic, and the warnings for skipped paths
 * @throws ContainerMountError when a setting entry is rejected
 */
export async function resolveMounts(
  input: ResolveMountsInput,
): Promise<{ mounts: readonly ContainerMount[]; warnings: readonly string[] }> {
  const exists = input.exists ?? pathExists;
  const warnings: string[] = [];
  const byPath = new Map<string, ContainerMount>();

  // Lowest priority first: a later set replaces an earlier mount at the same container path.
  byPath.set(join(input.home, ".omp"), {
    containerPath: join(input.home, ".omp"),
    volume: CONTAINER_STATE_VOLUME,
    flags: [],
    source: "state",
  });
  const sessionDir = resolve(input.sessionDir);
  // The automatic binds share one SELinux label when relabeling; a `-v` argument cannot hold `:`.
  const autoFlags = input.relabel ? ["rw", "z"] : ["rw"];
  const assertRelabelable = (folder: string): void => {
    if (input.relabel && folder.includes(":")) {
      throw new ContainerMountError(
        l10n.t(
          "The folder `{0}` contains `:` and cannot be relabeled for SELinux. Turn off `omp.container.selinuxRelabel` or use a folder without `:`.",
          folder,
        ),
      );
    }
  };
  assertRelabelable(sessionDir);
  byPath.set(sessionDir, {
    containerPath: sessionDir,
    hostPath: sessionDir,
    flags: autoFlags,
    source: "state",
  });

  // Workspace folders are mounted read-write; a missing one is skipped with a warning.
  for (const folder of input.workspaceFolders) {
    if (!(await exists(folder))) {
      warnings.push(
        l10n.t("The workspace folder `{0}` does not exist and is not mounted.", folder),
      );
      continue;
    }
    assertRelabelable(folder);
    byPath.set(folder, {
      containerPath: folder,
      hostPath: folder,
      flags: autoFlags,
      source: "automatic",
    });
  }

  // Setting entries, lowest priority first: global, user, workspace, then folders last to first.
  const { folderValues, workspaceValue, userValue } = input.projectMounts;
  const layers: readonly [readonly string[] | undefined, "global" | "project"][] = [
    [input.globalMounts, "global"],
    [userValue, "project"],
    [workspaceValue, "project"],
    ...[...folderValues]
      .reverse()
      .map((values): [readonly string[] | undefined, "project"] => [values, "project"]),
  ];
  for (const [entries, source] of layers) {
    for (const entry of entries ?? []) {
      const { hostPath, flags } = parseMountEntry(entry, input.home);
      if (!(await exists(hostPath))) {
        warnings.push(l10n.t("The mount path `{0}` does not exist and is not mounted.", hostPath));
        continue;
      }
      byPath.set(hostPath, { containerPath: hostPath, hostPath, flags, source });
    }
  }

  return { mounts: [...byPath.values()], warnings };
}

/**
 * Renders the mounts as container runtime arguments.
 *
 * @param mounts the resolved mounts
 * @returns the `--mount` and `-v` arguments, one option and one value each
 */
export function buildMountArgs(mounts: readonly ContainerMount[]): readonly string[] {
  const args: string[] = [];
  for (const mount of mounts) {
    // A volume always uses --mount.
    if (mount.volume !== undefined) {
      args.push(
        "--mount",
        `type=volume,${csvField("source", mount.volume)},${csvField("target", mount.containerPath)}`,
      );
      continue;
    }

    // Entries with only ro/rw use --mount, which fails on a missing source; other flags need -v.
    const host = mount.hostPath ?? "";
    if (mount.flags.every((flag) => flag === "ro" || flag === "rw")) {
      const readonly = mount.flags.includes("ro") ? ",readonly" : "";
      args.push(
        "--mount",
        `type=bind,${csvField("source", host)},${csvField("target", mount.containerPath)}${readonly}`,
      );
    } else {
      args.push("-v", `${host}:${mount.containerPath}:${mount.flags.join(",")}`);
    }
  }

  return args;
}

/**
 * Tells whether a host file is visible at the same path inside the container.
 *
 * @param realPath the real (symlink-resolved) host path
 * @param mounts the resolved mounts
 * @returns true when the deepest mount containing the path is a bind of the same host path
 */
export function isVisibleInContainer(realPath: string, mounts: readonly ContainerMount[]): boolean {
  // The deepest mount is the longest container path that equals the path or is a parent folder of it.
  let deepest: ContainerMount | undefined;
  for (const mount of mounts) {
    const prefix = mount.containerPath === "/" ? "/" : `${mount.containerPath}/`;
    const contains = realPath === mount.containerPath || realPath.startsWith(prefix);
    if (contains && (!deepest || mount.containerPath.length > deepest.containerPath.length)) {
      deepest = mount;
    }
  }

  return deepest?.hostPath !== undefined && deepest.hostPath === deepest.containerPath;
}

/**
 * Computes the sessions folder of a container tab.
 *
 * @param home the host home folder
 * @param runtimeLabel the label of the container runtime
 * @param realWorkingFolder the real path of the working folder
 * @returns `<home>/.omp/agent/container/sessions/<label>/<folder name>-<sha256 of the path>/`
 */
export function containerSessionDir(
  home: string,
  runtimeLabel: string,
  realWorkingFolder: string,
): string {
  const hash = createHash("sha256").update(realWorkingFolder).digest("hex");

  return `${join(home, SESSIONS_SUBPATH, runtimeLabel, `${basename(realWorkingFolder)}-${hash}`)}/`;
}

/**
 * Names the runtime in session folders.
 *
 * @param runtimeSetting the `omp.container.runtime` value
 * @returns the file name of the runtime program
 */
export function runtimeLabel(runtimeSetting: string): string {
  return basename(runtimeSetting);
}

/**
 * Reads the container runtime out of a session file path.
 *
 * @param home the host home folder
 * @param sessionFile the session file path
 * @returns the runtime label when the file lies under a container sessions folder, else undefined (a host session)
 */
export function containerSessionLabel(home: string, sessionFile: string): string | undefined {
  const root = `${join(home, SESSIONS_SUBPATH)}/`;
  if (!sessionFile.startsWith(root)) {
    return undefined;
  }
  const [label, ...rest] = sessionFile.slice(root.length).split("/");

  return label && rest.length > 0 ? label : undefined;
}

/**
 * Quotes one `key=value` field of a `--mount` CSV list, only when it needs it.
 *
 * @param key the field name
 * @param value the field value
 * @returns the field, wrapped in double quotes with inner quotes doubled when it holds `,`, `"` or a line break
 */
function csvField(key: string, value: string): string {
  const field = `${key}=${value}`;

  return /[,"\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field;
}

/**
 * Checks that a host path exists.
 *
 * @param path the host path
 * @returns true when it can be stat'ed
 */
async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);

    return true;
  } catch {
    return false;
  }
}
