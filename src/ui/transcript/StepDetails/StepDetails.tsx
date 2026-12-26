// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useContext, useState, type ReactNode } from "react";
import { StepOpenContext, StepWholeContext } from "../helpers/work-context";
import { useFocusWithin } from "../hooks/use-focus-within";

/**
 * The disclosure of one step: open while the step shows whole, one line once a newer step folds it.
 * The reader's own choice wins from then on, and a body that holds keyboard focus stays open until
 * focus leaves it.
 *
 * @param className the disclosure's class
 * @param defaultOpen whether the body shows while the step is whole
 * @param hidden whether an approval replaces the disclosure
 * @param answered whether the questions this step asked were answered, for a question recap
 * @param summary the summary element's content
 * @param summaryClassName the summary element's class
 * @param children the body
 * @returns the disclosure
 */
export function StepDetails({
  className = "omp-tool-details",
  defaultOpen = true,
  hidden,
  answered,
  summary,
  summaryClassName = "omp-operation-heading",
  children,
}: {
  className?: string;
  defaultOpen?: boolean;
  hidden?: boolean;
  answered?: boolean;
  summary: ReactNode;
  summaryClassName?: string;
  children: ReactNode;
}): ReactNode {
  const isWhole = useContext(StepWholeContext);
  const [chosen, setChosen] = useState<boolean>();
  const [hasFocus, focusProps] = useFocusWithin("summary");
  const open = chosen ?? ((defaultOpen && isWhole) || hasFocus);

  return (
    <details
      className={className}
      open={open}
      hidden={hidden}
      data-answered={answered}
      {...focusProps}
    >
      <summary
        className={summaryClassName}
        onClick={(event) => {
          // Remember the reader's choice instead of letting a newer step fold it.
          event.preventDefault();
          setChosen(!event.currentTarget.closest("details")!.open);
        }}
      >
        {summary}
      </summary>
      <StepOpenContext.Provider value={open}>{children}</StepOpenContext.Provider>
    </details>
  );
}
