/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Accessible modal primitive:
 * - Portal to document.body so overlays are never clipped by studio containers.
 * - role="dialog" + aria-modal + labelledby/label.
 * - Initial focus, Tab focus trap, Escape handling, focus restore and body scroll lock.
 */

import React, { useEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

export type ModalInitialFocus = "first" | "panel" | RefObject<HTMLElement | null>;

interface ModalProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  labelledBy?: string;
  label?: string;
  describedBy?: string;
  /** Whether Escape/backdrop close is currently allowed (e.g. false while submitting). */
  canClose?: boolean;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  lockScroll?: boolean;
  restoreFocus?: boolean;
  initialFocus?: ModalInitialFocus;
  /** Replaces the default centered overlay appearance when provided. */
  overlayClassName?: string;
  panelClassName?: string;
  panelStyle?: CSSProperties;
  panelId?: string;
}

interface ModalStackEntry {
  id: symbol;
  panel: HTMLElement;
}

const modalStack: ModalStackEntry[] = [];
let bodyLockCount = 0;
let savedBodyOverflow = "";
let savedBodyPaddingRight = "";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe",
  "object",
  "embed",
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function lockBodyScroll(): void {
  if (typeof document === "undefined") return;
  if (bodyLockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    savedBodyPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
    document.body.style.overflow = "hidden";
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }
  }
  bodyLockCount += 1;
}

function unlockBodyScroll(): void {
  if (typeof document === "undefined") return;
  bodyLockCount = Math.max(0, bodyLockCount - 1);
  if (bodyLockCount === 0) {
    document.body.style.overflow = savedBodyOverflow;
    document.body.style.paddingRight = savedBodyPaddingRight;
  }
}

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hasAttribute("disabled") || el.getAttribute("aria-hidden") === "true") return false;
    if (el.tabIndex < 0) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
}

function resolveInitialFocus(
  initialFocus: ModalInitialFocus,
  panel: HTMLElement
): HTMLElement {
  if (initialFocus === "panel") return panel;
  if (typeof initialFocus === "object" && initialFocus?.current) return initialFocus.current;
  return getFocusableElements(panel)[0] ?? panel;
}

export const Modal: React.FC<ModalProps> = ({
  open,
  onClose,
  children,
  labelledBy,
  label,
  describedBy,
  canClose = true,
  closeOnBackdrop = true,
  closeOnEscape = true,
  lockScroll = true,
  restoreFocus = true,
  initialFocus = "first",
  overlayClassName,
  panelClassName = "",
  panelStyle,
  panelId,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);

  // Keep latest config available to the long-lived keydown/cleanup closure.
  const onCloseRef = useRef(onClose);
  const canCloseRef = useRef(canClose);
  const closeOnBackdropRef = useRef(closeOnBackdrop);
  const closeOnEscapeRef = useRef(closeOnEscape);
  const lockScrollRef = useRef(lockScroll);
  const restoreFocusRef = useRef(restoreFocus);
  const initialFocusRef = useRef(initialFocus);
  onCloseRef.current = onClose;
  canCloseRef.current = canClose;
  closeOnBackdropRef.current = closeOnBackdrop;
  closeOnEscapeRef.current = closeOnEscape;
  lockScrollRef.current = lockScroll;
  restoreFocusRef.current = restoreFocus;
  initialFocusRef.current = initialFocus;

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;

    const previousActive =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const entry: ModalStackEntry = { id: Symbol("studio-modal"), panel };
    modalStack.push(entry);
    if (lockScrollRef.current) lockBodyScroll();

    const focusTarget = resolveInitialFocus(initialFocusRef.current, panel);
    focusTarget.focus({ preventScroll: true });

    const isTopModal = () => modalStack[modalStack.length - 1] === entry;

    const onKeyDown = (e: KeyboardEvent) => {
      if (!isTopModal()) return;
      if (e.isComposing) return;

      if (e.key === "Escape") {
        if (closeOnEscapeRef.current) {
          e.preventDefault();
          e.stopPropagation();
          if (canCloseRef.current) onCloseRef.current();
        }
        return;
      }

      if (e.key !== "Tab") return;
      const focusables = getFocusableElements(panel);
      if (focusables.length === 0) {
        e.preventDefault();
        panel.focus({ preventScroll: true });
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      const activeIndex =
        active instanceof HTMLElement ? focusables.indexOf(active) : -1;

      if (e.shiftKey) {
        // activeIndex === -1 covers the panel itself (initialFocus="panel") and focus that
        // escaped elsewhere, both of which must wrap to the last control.
        if (activeIndex <= 0) {
          e.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (activeIndex === -1 || activeIndex === focusables.length - 1) {
        e.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    // Capture phase so background hotkeys/Escape handlers do not fire behind an open modal.
    document.addEventListener("keydown", onKeyDown, true);

    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      const index = modalStack.indexOf(entry);
      if (index >= 0) modalStack.splice(index, 1);
      if (lockScrollRef.current) unlockBodyScroll();

      const remainingTop = modalStack[modalStack.length - 1] ?? null;
      const canRestore =
        restoreFocusRef.current &&
        previousActive &&
        document.contains(previousActive) &&
        (!remainingTop || remainingTop.panel.contains(previousActive));
      if (canRestore) {
        previousActive.focus({ preventScroll: true });
      }
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (closeOnBackdropRef.current && canCloseRef.current) onCloseRef.current();
  };

  const overlayClasses =
    overlayClassName ?? "items-center justify-center bg-slate-950/70 p-3 backdrop-blur-xs sm:p-4";

  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex ${overlayClasses}`}
      onClick={handleBackdropClick}
      data-modal-overlay="true"
    >
      <div
        ref={panelRef}
        id={panelId}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={labelledBy ? undefined : label}
        aria-describedby={describedBy}
        tabIndex={-1}
        style={panelStyle}
        className={`outline-none ${panelClassName}`}
      >
        {children}
      </div>
    </div>,
    document.body
  );
};
