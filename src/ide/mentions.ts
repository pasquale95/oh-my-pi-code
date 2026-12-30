// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { CancellationToken, Uri } from "vscode";
import type { WorkspacePort } from "../ports/workspace";
import type { VscodeEnv } from "./vscode-env";

// Exclusions that keep their meaning inside a brace group: they match at any depth and hold no
// glob syntax that a group would split, nest or anchor differently.
const GROUPABLE_EXCLUDE = /^\*\*\/[^{}[\],\\]*[^{}[\],\\/]$/;

/**
 * Finds every workspace file, honoring VS Code's configured search exclusions.
 *
 * Each root is searched on its own so its resource-scoped `search.exclude` applies.
 *
 * @param env the vscode facade used for workspace search
 * @param token cancels an obsolete catalog request
 * @param workspace formats unambiguous file references
 * @returns workspace-relative paths only when unambiguous, otherwise absolute file paths
 */
export async function findMentionCandidates(
  env: VscodeEnv,
  token: CancellationToken,
  workspace: WorkspacePort,
): Promise<readonly string[]> {
  const perRoot = await Promise.all(
    workspace.all().map(async (root) => findRootFiles(env, token, env.Uri.file(root))),
  );

  // Keep exact identities in multi-root and outside the working folder; nested roots can repeat a file.
  const files = new Map<string, string>();
  for (const uri of perRoot.flat()) {
    files.set(uri.toString(), workspace.reference(uri.fsPath));
  }

  return [...files.values()];
}

/**
 * Keeps only the references that currently name a regular file.
 *
 * Reads metadata only, and independently of picker exclusions, so a file the picker hides
 * still validates. A missing path, a directory or an unreadable entry fails closed on its own.
 *
 * @param env the vscode facade used for file metadata
 * @param workspace anchors relative references
 * @param paths working-folder-relative or absolute references
 * @returns the original references confirmed to be files, in input order
 */
export async function validateMentionPaths(
  env: VscodeEnv,
  workspace: WorkspacePort,
  paths: readonly string[],
): Promise<readonly string[]> {
  const verdicts = await Promise.all(
    paths.map(async (path) => {
      // An empty reference would resolve to the working folder; it names no file.
      if (path === "") {
        return false;
      }
      try {
        // FileType is a bit set: a symlink to a file is File | SymbolicLink.
        const { type } = await env.workspace.fs.stat(env.Uri.file(workspace.resolve(path)));
        return (type & env.FileType.File) !== 0;
      } catch {
        return false;
      }
    }),
  );

  return paths.filter((_, index) => verdicts[index]);
}

/**
 * Lists one root's files that survive both files.exclude and search.exclude.
 *
 * @param env the vscode facade used for workspace search
 * @param token cancels the searches
 * @param root the workspace folder to search
 * @returns the root's visible file URIs
 */
async function findRootFiles(
  env: VscodeEnv,
  token: CancellationToken,
  root: Uri,
): Promise<readonly Uri[]> {
  const include = new env.RelativePattern(root, "**/*");
  const patterns = searchExcludePatterns(env, root);

  // Every scan except a null exclude applies files.exclude, including conditional sibling rules.
  if (patterns.length === 0) {
    return env.workspace.findFiles(include, undefined, undefined, token);
  }

  // Simple patterns share one scan, so none of them walks a directory another one skips, such as
  // node_modules. The others run alone, because a group could change what they match.
  const simple = patterns.filter((pattern) => GROUPABLE_EXCLUDE.test(pattern));
  const others = patterns.filter((pattern) => !GROUPABLE_EXCLUDE.test(pattern));
  const excludes = simple.length > 1 ? [`{${simple.join(",")}}`, ...others] : patterns;

  // A file must survive every scan.
  const [first = [], ...rest] = await Promise.all(
    excludes.map((pattern) => env.workspace.findFiles(include, pattern, undefined, token)),
  );
  const survivors = rest.map((uris) => new Set(uris.map((uri) => uri.toString())));

  return first.filter((uri) => survivors.every((kept) => kept.has(uri.toString())));
}

/**
 * Reads one root's unconditional search exclusions that findFiles can apply directly.
 *
 * @param env the vscode facade used for configuration access
 * @param root the workspace folder whose resource-scoped setting applies
 * @returns enabled search exclusion patterns
 */
function searchExcludePatterns(env: VscodeEnv, root: Uri): readonly string[] {
  // Conditional exclusions need sibling evaluation, which findFiles does not expose.
  return Object.entries(
    env.workspace
      .getConfiguration("search", root)
      .get<Record<string, boolean | { when: string }>>("exclude", {}),
  )
    .filter(([, enabled]) => enabled === true)
    .map(([pattern]) => pattern);
}
