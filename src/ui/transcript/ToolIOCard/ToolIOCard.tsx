// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useContext, type CSSProperties, type ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";
import { ImageOverlay } from "../../components/ImageOverlay/ImageOverlay";
import { ExpandCollapseButton } from "../ExpandCollapseButton/ExpandCollapseButton";
import { TranscriptPreferencesContext } from "../helpers/transcript-preferences";
import { useNativeToolView } from "../hooks/use-native-tool-view";
import { StepDetails } from "../StepDetails/StepDetails";

/**
 * Renders the expandable card body shared by every tool that has no
 * specialized look of its own: a heading with the tool's name, the
 * input the agent gave it, and its output, shown live while it runs.
 * Clicking the heading collapses the card back to one line.
 *
 * @param name the invoked tool name used by omp's renderer
 * @param args the original tool arguments
 * @param result the normalized tool result, or undefined before completion
 * @param partialResult output streamed before completion
 * @param running whether the tool is actively executing
 * @param hidden whether approval is hiding the disclosure and native host
 * @param displayName the tool's visible heading
 * @param intent the heading's supporting text or specialized label
 * @param lead what the card shows above the input, when the tool has more to say
 * @param defaultOpen whether the disclosure starts expanded
 * @param markdownOutput whether output is rendered as Markdown without an IN section
 * @param onOpenInput opens the complete input in the editor
 * @param onOpenOutput opens the complete output snapshot in the editor
 * @returns the shared tool disclosure with its native input and output
 */
export function ToolIOCard({
  name,
  args,
  result,
  partialResult,
  running,
  hidden,
  displayName,
  intent,
  lead,
  defaultOpen,
  markdownOutput = false,
  onOpenInput,
  onOpenOutput,
}: {
  name: string;
  args: unknown;
  result?: unknown;
  partialResult?: unknown;
  running: boolean;
  hidden: boolean;
  displayName: string;
  intent: ReactNode;
  lead?: ReactNode;
  defaultOpen: boolean;
  markdownOutput?: boolean;
  onOpenInput?: () => void;
  onOpenOutput?: () => void;
}): ReactNode {
  // A section without a preview size always shows all of its content.
  const preferences = useContext(TranscriptPreferencesContext);
  const inputCollapses = preferences.inputPreviewLines !== null;
  const outputCollapses = !markdownOutput && preferences.outputPreviewLines !== null;
  const inputPreviewLines = preferences.inputPreviewLines ?? 1;
  const outputPreviewLines = preferences.outputPreviewLines ?? 1;
  const {
    hostRef,
    inputMainRef,
    metadataRef,
    inputExpanded,
    setInputExpanded,
    inputHasMore,
    outputExpanded,
    setOutputExpanded,
    hiddenLines,
    imagePreview,
    setImagePreview,
  } = useNativeToolView({
    name,
    args,
    result,
    partialResult,
    running,
    markdownOutput,
    inputPreviewLines,
    outputPreviewLines,
  });

  // The reader's choice wins; untouched output follows the auto-expand preference while running.
  const outputOpen = outputExpanded ?? (preferences.autoExpandOutput && running);
  const inputScrolls = inputCollapses && !inputExpanded && inputHasMore;
  let outputSize = "preview";
  if (!outputCollapses || outputExpanded === true) {
    outputSize = "full";
  } else if (outputOpen) {
    outputSize = "auto";
  }
  const outputScrolls = outputSize !== "full" && hiddenLines > 0;

  return (
    <StepDetails
      defaultOpen={defaultOpen}
      hidden={hidden}
      summary={
        <>
          <span className="omp-tool-name">{displayName}</span>
          <span className="omp-tool-intent">{intent}</span>
          <span className="omp-tool-metadata" ref={metadataRef} hidden />
          <span className="omp-thinking-chev" aria-hidden />
        </>
      }
    >
      <div className="omp-tool-io">
        {lead}
        <div className="omp-tool-input" hidden={markdownOutput}>
          <span className="omp-tool-label">{l10n.t("IN")}</span>
          <div
            className="omp-tool-summary"
            // The keyboard scrolls a preview that hides text once it has focus.
            tabIndex={inputScrolls ? 0 : undefined}
            role={inputScrolls ? "group" : undefined}
            aria-label={inputScrolls ? l10n.t("IN") : undefined}
            data-expanded={!inputCollapses || inputExpanded}
            style={{ "--omp-tool-preview-lines": inputPreviewLines } as CSSProperties}
          >
            <div className="omp-tool-summary-main" ref={inputMainRef} />
          </div>
          <div className="omp-card-actions">
            <button
              type="button"
              className="omp-icon-button omp-tool-copy"
              aria-label={l10n.t("Copy input")}
              title={l10n.t("Copy input")}
              onClick={() =>
                void navigator.clipboard.writeText(inputMainRef.current?.textContent ?? "")
              }
            >
              <Icon name="copy" />
            </button>
            {onOpenInput ? (
              <button
                type="button"
                className="omp-icon-button omp-tool-open-input"
                aria-label={l10n.t("Open input in editor")}
                title={l10n.t("Open input in editor")}
                onClick={onOpenInput}
              >
                <Icon name="link-external" />
              </button>
            ) : null}
            {inputCollapses && inputHasMore ? (
              <ExpandCollapseButton
                expanded={inputExpanded}
                section="input"
                onToggle={() => setInputExpanded(!inputExpanded)}
              />
            ) : null}
          </div>
        </div>
        <div
          className="omp-tool-output"
          hidden={result === undefined && partialResult === undefined}
        >
          {!markdownOutput ? <span className="omp-tool-label">{l10n.t("OUT")}</span> : null}
          <div className="omp-tool-output-content">
            <div
              className="omp-tool-output-viewport"
              tabIndex={outputScrolls ? 0 : undefined}
              role={outputScrolls ? "group" : undefined}
              aria-label={outputScrolls ? l10n.t("OUT") : undefined}
              data-size={outputSize}
              style={{ "--omp-tool-preview-lines": outputPreviewLines } as CSSProperties}
              ref={hostRef}
              hidden={hidden}
            />
          </div>
          <div className="omp-card-actions">
            {onOpenOutput && (result !== undefined || partialResult !== undefined) ? (
              <button
                type="button"
                className="omp-icon-button omp-tool-open-output"
                aria-label={l10n.t("Open output in editor")}
                title={l10n.t("Open output in editor")}
                onClick={onOpenOutput}
              >
                <Icon name="link-external" />
              </button>
            ) : null}
            {outputCollapses && hiddenLines > 0 ? (
              <ExpandCollapseButton
                expanded={outputOpen}
                section="output"
                onToggle={() => setOutputExpanded(!outputOpen)}
              />
            ) : null}
          </div>
        </div>
      </div>
      {imagePreview ? (
        <ImageOverlay
          src={imagePreview.src}
          label={imagePreview.label}
          onClose={() => setImagePreview(undefined)}
        />
      ) : null}
    </StepDetails>
  );
}
