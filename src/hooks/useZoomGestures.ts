import { useCallback, useEffect, useRef, useState } from "react";
import { clampZoom, computePinchZoom, computeWheelZoom } from "../utils/zoomMath";

export interface ZoomGestureOptions {
  min: number;
  max: number;
  /** Current numeric zoom (callers using a "fit" mode should map it to a sensible number). */
  getZoom: () => number;
  /** Called with the next absolute, already-clamped zoom value. */
  onChange: (next: number) => void;
  /** Optional wheel sensitivity override (see computeWheelZoom). */
  wheelSensitivity?: number;
}

export type ZoomGestureRef = (node: HTMLElement | null) => void;

/**
 * Attaches native Ctrl/Cmd+wheel and two-finger touch pinch listeners to a
 * preview scroll container. Native listeners are required because React's
 * delegated wheel events are passive and cannot reliably preventDefault(),
 * which lets the browser page-zoom instead of the preview.
 *
 * Returns a stable callback ref so callers can attach it directly or merge it
 * with their own ref via useCallback.
 */
export function useZoomGestures(options: ZoomGestureOptions): ZoomGestureRef {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const wheelStateRef = useRef<{ external: number; pending: number } | null>(null);
  const [node, setNode] = useState<HTMLElement | null>(null);

  const attach = useCallback((next: HTMLElement | null) => {
    setNode(next);
  }, []);

  useEffect(() => {
    if (!node) return;

    const handleWheel = (event: WheelEvent) => {
      const opts = optionsRef.current;
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      if (event.deltaY === 0) return;
      const external = opts.getZoom();
      const previous = wheelStateRef.current;
      // If React hasn't re-rendered yet, continue from our pending value so
      // rapid trackpad gestures accumulate instead of losing steps.
      const base =
        previous && previous.external === external ? previous.pending : external;
      const next = computeWheelZoom(
        base,
        event.deltaY,
        opts.min,
        opts.max,
        opts.wheelSensitivity
      );
      wheelStateRef.current = { external, pending: next };
      opts.onChange(next);
    };

    let pinch: { baseZoom: number; startDistance: number } | null = null;

    const touchDistance = (touches: TouchList): number => {
      const a = touches[0];
      const b = touches[1];
      return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    };

    const handleTouchStart = (event: TouchEvent) => {
      if (event.touches.length === 2) {
        const distance = touchDistance(event.touches);
        if (distance > 0) {
          const opts = optionsRef.current;
          pinch = {
            baseZoom: clampZoom(opts.getZoom(), opts.min, opts.max),
            startDistance: distance,
          };
        } else {
          pinch = null;
        }
      } else if (event.touches.length > 2) {
        pinch = null;
      }
    };

    const handleTouchMove = (event: TouchEvent) => {
      if (!pinch) return;
      if (event.touches.length !== 2) {
        pinch = null;
        return;
      }
      const distance = touchDistance(event.touches);
      if (!(distance > 0)) return;
      event.preventDefault();
      const opts = optionsRef.current;
      const next = computePinchZoom(
        pinch.baseZoom,
        pinch.startDistance,
        distance,
        opts.min,
        opts.max
      );
      opts.onChange(next);
    };

    const handleTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) pinch = null;
    };

    node.addEventListener("wheel", handleWheel, { passive: false });
    node.addEventListener("touchstart", handleTouchStart, { passive: true });
    node.addEventListener("touchmove", handleTouchMove, { passive: false });
    node.addEventListener("touchend", handleTouchEnd);
    node.addEventListener("touchcancel", handleTouchEnd);

    return () => {
      node.removeEventListener("wheel", handleWheel);
      node.removeEventListener("touchstart", handleTouchStart);
      node.removeEventListener("touchmove", handleTouchMove);
      node.removeEventListener("touchend", handleTouchEnd);
      node.removeEventListener("touchcancel", handleTouchEnd);
      pinch = null;
    };
  }, [node]);

  return attach;
}
