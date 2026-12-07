// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { usePaneEvents } from "../hooks/use-pane-events";

/**
 * A shared modal image viewer backed by the browser's focus-managing dialog.
 *
 * @param src a trusted loaded image data URI
 * @param label the image's accessible name
 * @param onClose removes the viewer from its owning card
 * @returns the modal image viewer
 */
export function ImageOverlay({
  src,
  label,
  onClose,
}: {
  src: string;
  label: string;
  onClose: () => void;
}): ReactNode {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLElement | null | undefined>(undefined);
  const pane = usePaneEvents();

  // Opens the dialog after recording the element the browser should restore.
  /**
   * Opens the dialog and records the element whose focus should be restored.
   *
   * @returns cleanup that removes the Escape listener
   */
  function openDialog() {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    // Keep the original trigger when the viewer reopens after a tab switch.
    if (triggerRef.current === undefined) {
      triggerRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    dialog.showModal();
    closeButtonRef.current?.focus();

    // Modal dismissal owns Escape before any underlying question or approval shortcut, but only
    // for this pane's own key presses.
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && pane.reacts(event.target)) {
        event.preventDefault();
        event.stopPropagation();
        closeDialog();
      }
    };
    document.addEventListener("keydown", dismissOnEscape, true);

    return () => {
      document.removeEventListener("keydown", dismissOnEscape, true);
      if (dialog.open) {
        dialog.close();
      }
    };
  }

  useLayoutEffect(openDialog, []);

  // Closes the native dialog before its owner unmounts it.
  /** Closes the native dialog and restores focus to its trigger. */
  function closeDialog() {
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close();
    }

    // Return focus to the triggering thumbnail before its owner unmounts the viewer.
    triggerRef.current?.focus();
    onClose();
  }

  // Lets native Escape cancellation close through the same focus path.
  /**
   * Routes native cancellation through the shared close path.
   *
   * @param event the native dialog cancellation event
   */
  function handleCancel(event: React.SyntheticEvent<HTMLDialogElement>) {
    event.preventDefault();
    closeDialog();
  }

  // Closes only clicks on the dim backdrop, never clicks on the image itself.
  /**
   * Dismisses the viewer only when its backdrop is clicked.
   *
   * @param event the backdrop click event
   */
  function handleBackdropClick(event: React.MouseEvent<HTMLDialogElement>) {
    if (event.target === event.currentTarget) {
      closeDialog();
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="omp-image-overlay"
      aria-label={label}
      onCancel={handleCancel}
      onClick={handleBackdropClick}
    >
      <img className="omp-image-overlay-img" src={src} alt={label} />
      <button
        ref={closeButtonRef}
        className="omp-image-overlay-close"
        type="button"
        aria-label={l10n.t("Close image")}
        onClick={closeDialog}
      >
        ×
      </button>
    </dialog>
  );
}
