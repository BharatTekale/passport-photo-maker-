/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect } from "react";

export interface StudioShortcutHandlers {
  onPrint?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onPrevPage?: () => void;
  onNextPage?: () => void;
  onDelete?: () => void;
  onToggleHelp?: () => void;
  enabled?: boolean;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return false;
}

/**
 * Operator keyboard shortcut hook for fast studio & CSC workflows.
 * Automatically ignores typing inside inputs/textareas.
 */
export function useStudioShortcuts(handlers: StudioShortcutHandlers) {
  const {
    onPrint,
    onUndo,
    onRedo,
    onPrevPage,
    onNextPage,
    onDelete,
    onToggleHelp,
    enabled = true,
  } = handlers;

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (typeof e.key !== "string") return;
      // Ignore global shortcuts while a modal dialog is open so actions never fire behind it
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const mod = e.ctrlKey || e.metaKey;
      const inInput = isEditableElement(e.target);
      const lowerKey = e.key.toLowerCase();

      // Ctrl+P -> open studio Print Preview cleanly instead of raw browser chrome print
      if (mod && lowerKey === "p" && onPrint) {
        e.preventDefault();
        onPrint();
        return;
      }

      if (inInput) return;

      if (mod && lowerKey === "z" && !e.shiftKey && onUndo) {
        e.preventDefault();
        onUndo();
        return;
      }

      if (
        ((mod && lowerKey === "y") ||
          (mod && e.shiftKey && lowerKey === "z")) &&
        onRedo
      ) {
        e.preventDefault();
        onRedo();
        return;
      }

      if (e.key === "ArrowLeft" && !mod && !e.altKey && onPrevPage) {
        e.preventDefault();
        onPrevPage();
        return;
      }

      if (e.key === "ArrowRight" && !mod && !e.altKey && onNextPage) {
        e.preventDefault();
        onNextPage();
        return;
      }

      if (e.key === "Delete" && !mod && onDelete) {
        e.preventDefault();
        onDelete();
        return;
      }

      if (e.key === "?" && onToggleHelp) {
        e.preventDefault();
        onToggleHelp();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enabled, onPrint, onUndo, onRedo, onPrevPage, onNextPage, onDelete, onToggleHelp]);
}
