// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { ImageContent } from "../../../protocol/omp";
import { ImageCard } from "../../components/ImageCard/ImageCard";
import { ActiveFileCandidate } from "../ActiveFileCandidate/ActiveFileCandidate";
import { ChipAction } from "../ChipAction/ChipAction";
import { FileAttachment } from "../FileAttachment/FileAttachment";

/**
 * Renders the composer's file, image, and active-file attachments.
 *
 * @param props the current attachments and their actions
 * @returns the attachment strip
 */
export function ComposerAttachments({
  activeFile,
  workspaceFolders,
  isActiveTabAttachable,
  attachedPaths,
  copies = [],
  images,
  onAttach,
  onRemoveFile,
  onRemoveCopy,
  onRemoveImage,
}: {
  activeFile?: string;
  workspaceFolders?: readonly string[];
  isActiveTabAttachable: boolean;
  attachedPaths: readonly string[];
  copies?: readonly File[];
  images: readonly ImageContent[];
  onAttach: (path: string) => void;
  onRemoveFile: (path: string) => void;
  onRemoveCopy?: (file: File) => void;
  onRemoveImage: (index: number) => void;
}): ReactNode {
  return (
    <div
      className="omp-context-chips omp-active-file-row"
      hidden={
        !isActiveTabAttachable &&
        !activeFile &&
        attachedPaths.length === 0 &&
        copies.length === 0 &&
        images.length === 0
      }
    >
      {attachedPaths.map((path) => (
        <FileAttachment
          key={path}
          path={path}
          workspaceFolders={workspaceFolders}
          onRemove={onRemoveFile}
        />
      ))}
      {copies.map((file, index) => (
        <FileAttachment
          key={`copy:${index}`}
          path={file.name}
          isCopy
          onRemove={() => onRemoveCopy?.(file)}
        />
      ))}
      {images.map((image, index) => (
        <ImageCard
          image={image}
          label={l10n.t("Image {0}", index + 1)}
          key={index}
          remove={
            <ChipAction
              icon="close"
              aria-label={l10n.t("Remove image {0}", index + 1)}
              title={l10n.t("Remove image {0}", index + 1)}
              onClick={(event) => {
                event.stopPropagation();
                onRemoveImage(index);
              }}
            />
          }
        />
      ))}
      <ActiveFileCandidate
        activeFile={activeFile && !attachedPaths.includes(activeFile) ? activeFile : undefined}
        workspaceFolders={workspaceFolders}
        onAttach={onAttach}
      />
    </div>
  );
}
