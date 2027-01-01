// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type * as vscode from "vscode";
import type { IssueCatalog, IssueSummary } from "../protocol/webview-messages";
import type { VscodeEnv } from "./vscode-env";

// The slice of the built-in git extension's API this module reads.
interface GitRemote {
  readonly name: string;
  readonly fetchUrl?: string;
}
interface GitRepository {
  readonly state: {
    readonly remotes: readonly GitRemote[];
    // The checked-out branch; `upstream` names the remote it tracks, when it tracks one.
    readonly HEAD?: { readonly upstream?: { readonly remote: string } };
  };
}
interface GitApi {
  readonly repositories: readonly GitRepository[];
  getRepository(uri: vscode.Uri): GitRepository | null;
}
interface GitExtension {
  getAPI(version: 1): GitApi;
}

// Matches a whole github.com remote: URL forms (https, ssh, git, optional user and port) or
// the scp-like `user@github.com:` form. Other hosts, Enterprise domains included, never match.
const GITHUB_REMOTE =
  /^(?:(?:https?|ssh|git):\/\/(?:[^@/]+@)?github\.com(?::\d+)?\/|[\w.-]+@github\.com:)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i;

const FETCH_TIMEOUT_MS = 10_000;

const NO_REPOSITORY = "No github.com repository in this workspace.";
const SIGNED_OUT = "Allow GitHub access from the Accounts menu to list issues and pull requests.";
const FAILED = "Couldn’t load GitHub issues.";

/**
 * Reads `owner/repo` from a github.com remote URL.
 *
 * @param url a git remote fetch URL
 * @returns `owner/repo`, or undefined for other hosts
 */
export function parseGitHubRemote(url: string): string | undefined {
  const match = GITHUB_REMOTE.exec(url);

  return match ? `${match[1]}/${match[2]}` : undefined;
}

/**
 * Loads the open issues and pull requests of the GitHub repository that owns a file, one page at a time.
 *
 * Never opens a sign-in dialog; without access, VS Code shows a sign-in entry in the Accounts menu.
 * A repository without open entries, such as a fork, gives way to the next GitHub remote.
 * A failure before the first page becomes a warning; a later failure ends the list early.
 *
 * @param env the VS Code facade
 * @param file the active file, used to pick its repository; the first repository otherwise
 * @param signal stops loading pages once aborted
 * @returns the first page as a catalog, or an empty one carrying a warning, then each later page newest first
 */
export async function* findGitHubIssues(
  env: VscodeEnv,
  file: vscode.Uri | undefined,
  signal: AbortSignal,
): AsyncGenerator<IssueCatalog> {
  // Order the GitHub repositories: the remote the current branch tracks, then origin, then the others.
  const repository = await gitRepository(env, file);
  const remotes = repository?.state.remotes ?? [];
  const tracked = repository?.state.HEAD?.upstream?.remote;
  const rank = (remote: GitRemote) =>
    remote.name === tracked ? 2 : remote.name === "origin" ? 1 : 0;
  const ordered = [...remotes].sort((a, b) => rank(b) - rank(a));
  const repos = new Set(
    ordered.flatMap((remote) => parseGitHubRemote(remote.fetchUrl ?? "") ?? []),
  );
  const [preferred] = repos;
  if (preferred === undefined) {
    yield { repo: "", issues: [], warning: NO_REPOSITORY };
    return;
  }

  let loaded = false;
  try {
    // Without options VS Code shows no dialog, only an Accounts-menu entry to grant this extension access.
    const session = await env.authentication.getSession("github", ["repo"]);
    if (!session) {
      yield { repo: preferred, issues: [], warning: SIGNED_OUT };
      return;
    }

    for (const repo of repos) {
      // Load every page of open issues; GitHub lists pull requests among them.
      let next: URLSearchParams | undefined = new URLSearchParams({ page: "1" });
      while (next && !signal.aborted) {
        // Page URLs are always built here, so the token only ever goes to api.github.com.
        const url = new URL(`https://api.github.com/repos/${repo}/issues?state=open&per_page=100`);
        for (const [key, value] of next) {
          url.searchParams.set(key, value);
        }
        const response = await fetch(url, {
          headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${session.accessToken}`,
          },
          signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
        });
        if (!response.ok) {
          throw new Error(`GitHub answered ${response.status}`);
        }
        const issues = toIssues(await response.json());
        next = nextPage(response.headers.get("link"));

        // Hold back an empty only page, so the next repository can still answer.
        if (loaded || issues.length > 0 || next) {
          yield { repo, issues };
          loaded = true;
        }
      }

      // The list shows one repository, so the first one with entries is the last one asked.
      if (loaded) {
        return;
      }
    }
    yield { repo: preferred, issues: [], warning: l10n.t("No open issues or pull requests.") };
  } catch {
    if (!loaded) {
      yield { repo: preferred, issues: [], warning: FAILED };
    }
  }
}

/**
 * Reads where the next page starts from GitHub's Link header.
 *
 * Large repositories page by an `after` cursor instead of a page number, so both are kept.
 * Only these values are taken; the linked URL itself is never fetched.
 *
 * @param link the response's Link header
 * @returns the `page` and `after` parameters of the next page, or undefined on the last page
 */
function nextPage(link: string | null): URLSearchParams | undefined {
  const target = /<([^>]*)>\s*;\s*rel="next"/.exec(link ?? "")?.[1];
  if (target === undefined || !URL.canParse(target)) {
    return undefined;
  }

  // Keep only the paging parameters, so the link cannot change what is requested.
  const linked = new URL(target).searchParams;
  const params = new URLSearchParams();
  for (const key of ["page", "after"]) {
    const value = linked.get(key);
    if (value !== null) {
      params.set(key, value);
    }
  }

  return params.size > 0 ? params : undefined;
}

/**
 * Finds the git repository that owns a file through the built-in git extension.
 *
 * @param env the VS Code facade
 * @param file the file whose repository is wanted
 * @returns the owning repository, the first one, or undefined when git is unavailable
 */
async function gitRepository(
  env: VscodeEnv,
  file: vscode.Uri | undefined,
): Promise<GitRepository | undefined> {
  // The git extension can be disabled, or its API can refuse to load.
  try {
    const extension = env.extensions.getExtension<GitExtension>("vscode.git");
    if (!extension) {
      return undefined;
    }
    const api = (extension.isActive ? extension.exports : await extension.activate()).getAPI(1);

    return (file && api.getRepository(file)) ?? api.repositories[0];
  } catch {
    return undefined;
  }
}

/**
 * Keeps the fields the palette needs from a GitHub issues response.
 *
 * @param body the parsed response body, untrusted
 * @returns issues and pull requests with a numeric number and a string title
 */
function toIssues(body: unknown): IssueSummary[] {
  if (!Array.isArray(body)) {
    return [];
  }

  return body.flatMap((item: Record<string, unknown>) =>
    typeof item?.number === "number" && typeof item.title === "string"
      ? [
          {
            number: item.number,
            title: item.title,
            isPullRequest: item.pull_request !== undefined,
            isDraft: item.draft === true,
          },
        ]
      : [],
  );
}
