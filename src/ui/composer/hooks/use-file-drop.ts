// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useEffect, useRef, useState, type DragEvent } from "react";

/**
 * Reports whether a drag event carries OS files.
 *
 * @param event the drag or drop event to inspect
 * @returns true when the transfer declares file items
 */
function hasDraggedFiles(event: DragEvent<HTMLElement>): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

/**
 * Drag-and-drop state and event handlers returned by {@link useFileDrop}.
 */
interface FileDropState {
  // Whether OS files are currently dragged over the drop target.
  readonly isDragOver: boolean;
  // Event handlers to spread onto the composer root element.
  readonly handlers: {
    readonly onDragEnter: (event: DragEvent<HTMLElement>) => void;
    readonly onDragOver: (event: DragEvent<HTMLElement>) => void;
    readonly onDragLeave: (event: DragEvent<HTMLElement>) => void;
    readonly onDropCapture: (event: DragEvent<HTMLElement>) => void;
  };
}

/**
 * Manages dropping OS files onto the composer.
 *
 * Tracks nested element crossings so the drop highlight stays active inside child elements, and
 * keeps every dropped file away from the message box, which would insert a file's text.
 *
 * VS Code listens for file drags on the window and turns the webview off as a drop target while
 * Shift is up. A drag the composer accepts stops before that, or a drop right after could be lost.
 *
 * @param options whether files can be attached now, and the callback that attaches them
 * @returns the drag highlight state and event handlers
 */
export function useFileDrop({
  canDrop,
  onDropFiles,
}: {
  canDrop: boolean;
  onDropFiles: (files: readonly File[], folderNames: readonly string[]) => void;
}): FileDropState {
  const dragDepthRef = useRef(0);
  const [isDragOver, setIsDragOver] = useState(false);

  // Clear any active drop highlight when the target can no longer accept files.
  useEffect(() => {
    if (!canDrop) {
      dragDepthRef.current = 0;
      setIsDragOver(false);
    }
  }, [canDrop]);

  /**
   * Highlights the composer while OS files enter it, tracking nested child crossings.
   *
   * @param event the dragenter event on the composer surface
   */
  const onDragEnter = (event: DragEvent<HTMLElement>) => {
    if (!canDrop || !hasDraggedFiles(event)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  };

  /**
   * Allows dropping OS files onto the composer and advertises a copy effect.
   *
   * @param event the dragover event on the composer surface
   */
  const onDragOver = (event: DragEvent<HTMLElement>) => {
    if (!canDrop || !hasDraggedFiles(event)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
  };

  /**
   * Clears the drop highlight once the dragged files leave the composer boundary.
   *
   * @param event the dragleave event on the composer surface
   */
  const onDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!hasDraggedFiles(event) || dragDepthRef.current === 0) {
      return;
    }
    dragDepthRef.current -= 1;
    if (dragDepthRef.current === 0) {
      setIsDragOver(false);
    }
  };

  /**
   * Hands dropped files over before the message box sees them.
   *
   * @param event the drop event on the composer surface
   */
  const onDropCapture = (event: DragEvent<HTMLElement>) => {
    // Reset the drag indicator even if the drop is ignored.
    dragDepthRef.current = 0;
    setIsDragOver(false);

    // Let dropped text behave normally.
    if (!hasDraggedFiles(event)) {
      return;
    }
    event.preventDefault();
    if (!canDrop) {
      return;
    }

    // A folder arrives as a file without content. Only its entry tells them apart, and the
    // browser offers that entry only during the event.
    const items = Array.from(event.dataTransfer.items ?? []).filter(({ kind }) => kind === "file");
    const files: File[] = [];
    const folderNames: string[] = [];
    for (const [index, file] of Array.from(event.dataTransfer.files).entries()) {
      if (items[index]?.webkitGetAsEntry()?.isDirectory) {
        folderNames.push(file.name);
      } else {
        files.push(file);
      }
    }
    // Some drags announce files and carry none.
    if (files.length > 0 || folderNames.length > 0) {
      onDropFiles(files, folderNames);
    }
  };

  return { isDragOver, handlers: { onDragEnter, onDragOver, onDragLeave, onDropCapture } };
}
