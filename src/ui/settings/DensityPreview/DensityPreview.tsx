// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { OperationIcon } from "../../transcript/OperationIcon/OperationIcon";
import { WorkTime } from "../../transcript/WorkTime/WorkTime";

/**
 * A small sample conversation that shows the spacing of a transcript density.
 * It uses the transcript's own class names, so it follows the real spacing
 * rules instead of repeating them. The sample text is illustrative.
 *
 * @param density the density to show, as the transcript names it
 * @returns the sample, hidden from assistive technology
 */
export function DensityPreview({ density }: { density: string }): ReactNode {
  return (
    <div className={`omp-density-preview omp-transcript omp-density-${density}`} aria-hidden>
      <div className="omp-turn">
        <div className="omp-message-row" data-role="user">
          <div className="omp-message-body">{l10n.t("Rename the date helper")}</div>
        </div>
        <div className="omp-turn-flow">
          <div className="omp-operation omp-work-step" data-omp-card-state="success">
            <OperationIcon icon="file-text" />
            <div className="omp-operation-heading">
              Read
              <span className="omp-operation-status">src/format.ts</span>
            </div>
          </div>
          <div className="omp-operation omp-work-step" data-omp-card-state="success">
            <OperationIcon icon="edit" />
            <div className="omp-operation-heading">
              Edit
              <span className="omp-operation-status">src/format.ts</span>
            </div>
          </div>
          <WorkTime durationMs={8_200} />
          <div className="omp-message-body omp-operation" data-omp-card-state="neutral">
            {l10n.t("Renamed it in two files.")}
          </div>
        </div>
      </div>
      <div className="omp-turn">
        <div className="omp-message-row" data-role="user">
          <div className="omp-message-body">{l10n.t("Run the tests")}</div>
        </div>
        <div className="omp-turn-flow">
          <div className="omp-operation omp-work-step" data-omp-card-state="success">
            <OperationIcon icon="terminal" />
            <div className="omp-operation-heading">
              Bash
              <span className="omp-operation-status">bun test</span>
            </div>
          </div>
          <WorkTime durationMs={12_600} />
          <div className="omp-message-body omp-operation" data-omp-card-state="neutral">
            {l10n.t("All tests pass.")}
          </div>
        </div>
      </div>
    </div>
  );
}
