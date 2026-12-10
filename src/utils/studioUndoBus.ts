/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from "react";

export interface StudioHistoryDescriptor {
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  label?: string;
}

interface InternalEntry extends StudioHistoryDescriptor {
  id: number;
}

let nextId = 1;
const stack: InternalEntry[] = [];
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

function getActiveEntry(): InternalEntry | null {
  return stack.length > 0 ? stack[stack.length - 1] : null;
}

/**
 * Registers the active tool/workspace's Undo/Redo controller with the global
 * studio top navbar. Supports nested tools (LIFO stack) cleanly and never
 * leaks listeners on unmount.
 */
export function useRegisterStudioHistory(
  descriptor: StudioHistoryDescriptor | null
): void {
  const idRef = useRef<number | null>(null);
  const latestRef = useRef<StudioHistoryDescriptor | null>(descriptor);
  latestRef.current = descriptor;

  useEffect(() => {
    if (!descriptor) {
      if (idRef.current !== null) {
        const idx = stack.findIndex((e) => e.id === idRef.current);
        if (idx !== -1) stack.splice(idx, 1);
        idRef.current = null;
        notify();
      }
      return;
    }

    if (idRef.current === null) {
      const id = nextId++;
      idRef.current = id;
      stack.push({
        id,
        canUndo: descriptor.canUndo,
        canRedo: descriptor.canRedo,
        label: descriptor.label,
        undo: () => latestRef.current?.undo(),
        redo: () => latestRef.current?.redo(),
      });
      notify();
    } else {
      const entry = stack.find((e) => e.id === idRef.current);
      if (entry) {
        entry.canUndo = descriptor.canUndo;
        entry.canRedo = descriptor.canRedo;
        entry.label = descriptor.label;
        notify();
      }
    }
  }, [descriptor?.canUndo, descriptor?.canRedo, descriptor?.label, Boolean(descriptor)]);

  useEffect(() => {
    return () => {
      if (idRef.current !== null) {
        const idx = stack.findIndex((e) => e.id === idRef.current);
        if (idx !== -1) stack.splice(idx, 1);
        idRef.current = null;
        notify();
      }
    };
  }, []);
}

export function useStudioHistoryState(): StudioHistoryDescriptor | null {
  const [, setTick] = useState(0);

  useEffect(() => {
    const onChange = () => setTick((t) => t + 1);
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  return getActiveEntry();
}
