// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import type { HostUriHandlerPort } from "../ports/host-bridge";
import type { WorkspacePort } from "../ports/workspace";
import { errorMessage } from "../protocol/errors";
import type { RpcHostUriRequest, RpcHostUriResult } from "../protocol/omp";
import type { VscodeEnv } from "./vscode-env";

/**
 * Connects the read-only vscode URI scheme to the host URI port. Requests
 * read live editor buffers, including changes that have not been saved.
 *
 * @param env the VS Code API adapter
 * @param workspace the folder tracker anchoring relative paths
 * @returns the host URI handler
 */
export function buildHostUriHandler(env: VscodeEnv, workspace: WorkspacePort): HostUriHandlerPort {
  return {
    schemes: () => [
      {
        scheme: "vscode",
        description:
          "Live buffer of a file inside an open workspace folder, including unsaved edits. Files outside the workspace folders are refused; read those with your own file tools.",
        writable: false,
        immutable: false,
      },
    ],
    handle: async (request) => handleHostUriRequest(env, request, workspace),
  };
}

/**
 * Decodes one URL component, treating a malformed escape as unparseable
 * input rather than an exception.
 *
 * @param value the still-encoded URL component
 * @returns the decoded text, or undefined when the escapes are malformed
 */
function decodeComponent(value: string): string | undefined {
  // A malformed escape is bad input, not a crash.
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

/**
 * Parses a `vscode://...`-scheme URL (as sent in RpcHostUriRequest.url,
 * always a WHATWG `URL.href` string per the CLI's own host-uris.ts) back
 * into a workspace-relative path. `new URL("vscode://src/x.ts")` splits
 * into `host="src", pathname="/x.ts"` — the leading path segment lands
 * in `host`, not `pathname`, unless the caller wrote a third slash
 * (`vscode:///src/x.ts`). Handled defensively since nothing in the CLI
 * mandates either form — this whole scheme is this extension's own
 * invention, so the agent only ever sees
 * whatever form our own tool-facing documentation asks it to write.
 *
 * @param href the vscode:// url string to parse
 * @returns the workspace-relative path, or undefined if unparseable
 */
export function parseVscodeUri(href: string): string | undefined {
  // Read the URL and keep only our own scheme.
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return undefined;
  }
  if (url.protocol !== "vscode:") {
    return undefined;
  }

  // Decode both halves: an encoded slash turns the whole path into an absolute one.
  const decodedPathname = decodeComponent(url.pathname);
  const decodedHost = decodeComponent(url.host);
  if (decodedPathname === undefined || decodedHost === undefined) {
    return undefined;
  }

  // Rejoin what the URL parser split: the first segment lands in the host.
  const pathname = decodedPathname.replace(/^\/+/, "");
  if (!decodedHost) {
    return pathname || undefined;
  }

  return pathname ? `${decodedHost}/${pathname}` : decodedHost;
}

/**
 * Resolves a path through every symlink it contains. A path that does not
 * exist yet is canonicalized through its nearest existing ancestor, so a
 * missing file still lands inside the folder it was named in.
 *
 * @param path the absolute path to canonicalize
 * @returns the path with every existing symlink resolved
 */
async function canonicalPath(path: string): Promise<string> {
  // An existing path resolves in one call, symlinks included.
  try {
    return await realpath(path);
  } catch {
    // A missing path is only as real as its parent, so resolve that and keep the name.
    const parent = dirname(path);
    if (parent === path) {
      return path;
    }

    return join(await canonicalPath(parent), basename(path));
  }
}

/**
 * Reports whether a path is one of the given folders or sits inside one.
 * Both sides are canonicalized first, so a symlink cannot point outside the
 * folders it appears to belong to, and a folder that shares a name prefix
 * with another cannot be used as a way in.
 *
 * @param path the absolute path to test
 * @param folders every folder open in the window, as absolute paths
 * @returns true when the path is inside at least one folder
 */
async function isInsideAnyFolder(path: string, folders: readonly string[]): Promise<boolean> {
  // Compare real locations, so a link cannot stand in for somewhere else.
  const target = await canonicalPath(path);

  // Accept the first folder that contains the target, as a descendant or as itself.
  for (const folder of folders) {
    const folderPath = await canonicalPath(folder);
    const relativePath = relative(folderPath, target);
    const isInside =
      relativePath === "" ||
      (relativePath !== ".." && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath));
    if (isInside) {
      return true;
    }
  }

  return false;
}

/**
 * Answers a `host_uri_request` for the `vscode` scheme, giving the agent the
 * live buffer — including unsaved edits — rather than the on-disk file.
 * `workspace.openTextDocument` returns the already-open in-memory
 * document when one exists, and opens the on-disk file otherwise; either
 * way its `.getText()` is exactly the content a `read` tool call should
 * see. Registered read-only (`writable:false` in the scheme definition
 * sent via set_host_uri_schemes), so `write` never reaches here in
 * practice — handled defensively rather than assumed unreachable.
 *
 * Only destinations inside a folder open in the window are read, symlinks
 * included. This route exists for live editor text, so it must not widen
 * what the agent can reach beyond the folders the user opened; files
 * outside them stay behind the agent's own tools and policy.
 *
 * @param env the vscode facade used to open documents
 * @param request the host_uri_request to answer
 * @param workspace the folder tracker anchoring relative paths
 * @returns the host_uri_result with content or an error
 */
export async function handleHostUriRequest(
  env: VscodeEnv,
  request: RpcHostUriRequest,
  workspace: WorkspacePort,
): Promise<RpcHostUriResult> {
  // The scheme is advertised read-only; refuse a write rather than trust that.
  if (request.operation === "write") {
    return {
      type: "host_uri_result",
      id: request.id,
      isError: true,
      error: "vscode:// is registered read-only.",
    };
  }

  // Turn the URL back into the path the agent named.
  const relativePath = parseVscodeUri(request.url);
  if (!relativePath) {
    return {
      type: "host_uri_result",
      id: request.id,
      isError: true,
      error: `Could not parse a path from ${request.url}`,
    };
  }

  try {
    const path = workspace.resolve(relativePath);

    // Refuse every destination outside the folders the user actually opened.
    const folders = workspace.all();
    if (!(await isInsideAnyFolder(path, folders))) {
      const reason =
        folders.length === 0
          ? "No workspace folder is open."
          : `${path} is outside the workspace folders.`;

      return {
        type: "host_uri_result",
        id: request.id,
        isError: true,
        error: `${reason} vscode:// reads only open workspace files; read other files with your own file tools.`,
      };
    }

    // Open the allowed document and hand back its live text.
    const uri = env.Uri.file(path);
    const document = await env.workspace.openTextDocument(uri);

    return {
      type: "host_uri_result",
      id: request.id,
      content: document.getText(),
      contentType: "text/plain",
    };
  } catch (error) {
    return {
      type: "host_uri_result",
      id: request.id,
      isError: true,
      error: errorMessage(error),
    };
  }
}
