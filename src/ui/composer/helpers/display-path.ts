// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * Renders a path for file chips and completion rows. Files in one workspace
 * root keep their root-relative path; files in several roots add the owning
 * root's basename, or keep their absolute path when another root shares that
 * basename. Paths outside the supplied roots show only their filename.
 *
 * @param path a relative or absolute file path
 * @param workspaceFolders open workspace roots used to qualify absolute paths
 * @returns the short display label
 */
export function displayPath(path: string, workspaceFolders?: readonly string[]): string {
  const normalizedPath = path.replaceAll("\\", "/");
  if (!/^(?:[a-zA-Z]:)?\//.test(normalizedPath)) {
    return normalizedPath;
  }

  // Prefer the most-specific workspace root when roots overlap.
  const roots = (workspaceFolders ?? []).map((folder) => {
    const normalizedFolder = folder.replaceAll("\\", "/");
    return normalizedFolder === "/" ? normalizedFolder : normalizedFolder.replace(/\/+$/, "");
  });
  let matchedRoot: string | undefined;
  for (const root of roots) {
    if (
      (normalizedPath === root || normalizedPath.startsWith(root === "/" ? root : `${root}/`)) &&
      root.length > (matchedRoot?.length ?? 0)
    ) {
      matchedRoot = root;
    }
  }
  if (!matchedRoot) {
    return normalizedPath.slice(normalizedPath.lastIndexOf("/") + 1) || normalizedPath;
  }

  const relativePath = normalizedPath.slice(matchedRoot.length).replace(/^\/+/, "");
  if ((workspaceFolders?.length ?? 0) <= 1) {
    return relativePath || matchedRoot.slice(matchedRoot.lastIndexOf("/") + 1);
  }

  // A root name shared with another root cannot tell the files apart.
  const rootName = matchedRoot.slice(matchedRoot.lastIndexOf("/") + 1);
  if (
    roots.some((root) => root !== matchedRoot && root.slice(root.lastIndexOf("/") + 1) === rootName)
  ) {
    return normalizedPath;
  }

  return relativePath ? `${rootName}/${relativePath}` : rootName;
}
