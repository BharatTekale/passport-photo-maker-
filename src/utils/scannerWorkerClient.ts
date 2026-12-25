/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  QuadCorners,
  ScanFilterPreset,
  warpAndEnhanceDocument,
} from "./perspectiveWarp";
import type { WarpWorkerRequest, WarpWorkerResponse } from "./scannerWorker";

let sharedWorker: Worker | null = null;
let workerFailed = false;
let reqIdSeq = 1;
const pending = new Map<
  number,
  { resolve: (buf: ArrayBuffer) => void; reject: (err: Error) => void }
>();

function getScannerWorker(): Worker | null {
  if (workerFailed || typeof Worker === "undefined") return null;
  if (!sharedWorker) {
    try {
      sharedWorker = new Worker(new URL("./scannerWorker.ts", import.meta.url), {
        type: "module",
      });
      sharedWorker.onmessage = (e: MessageEvent<WarpWorkerResponse>) => {
        const entry = pending.get(e.data.id);
        if (!entry) return;
        pending.delete(e.data.id);
        if (e.data.error || !e.data.outBuffer) {
          entry.reject(new Error(e.data.error || "Worker returned empty buffer"));
        } else {
          entry.resolve(e.data.outBuffer);
        }
      };
      sharedWorker.onerror = () => {
        workerFailed = true;
        sharedWorker?.terminate();
        sharedWorker = null;
        for (const [, p] of pending) {
          p.reject(new Error("Scanner worker unavailable"));
        }
        pending.clear();
      };
    } catch {
      workerFailed = true;
      return null;
    }
  }
  return sharedWorker;
}

/**
 * Warps and filters a scanned document off the main UI thread via Web Worker,
 * automatically falling back to synchronous canvas warp if Workers are blocked.
 */
export async function warpDocumentAsync(
  img: HTMLImageElement,
  corners: QuadCorners,
  outW: number,
  outH: number,
  options: {
    rotation?: number;
    filter?: ScanFilterPreset;
    brightness?: number;
    contrast?: number;
  } = {}
): Promise<HTMLCanvasElement> {
  const worker = getScannerWorker();
  if (!worker) {
    return warpAndEnhanceDocument(img, corners, outW, outH, options);
  }

  try {
    const rot = (((options.rotation || 0) % 360) + 360) % 360;
    const swap = rot === 90 || rot === 270;
    const srcW = swap ? img.naturalHeight : img.naturalWidth;
    const srcH = swap ? img.naturalWidth : img.naturalHeight;

    // Rasterize rotated source once to get raw pixel buffer for worker transfer
    const srcCanvas = document.createElement("canvas");
    srcCanvas.width = srcW;
    srcCanvas.height = srcH;
    const sctx = srcCanvas.getContext("2d", { willReadFrequently: true });
    if (!sctx) throw new Error("2D context unavailable");
    sctx.translate(srcW / 2, srcH / 2);
    sctx.rotate((rot * Math.PI) / 180);
    sctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    const srcData = sctx.getImageData(0, 0, srcW, srcH);

    const id = reqIdSeq++;
    const srcBuffer = srcData.data.buffer as ArrayBuffer;
    const req: WarpWorkerRequest = {
      id,
      srcBuffer,
      srcW,
      srcH,
      corners,
      outW,
      outH,
      filter: options.filter || "original",
      brightness: options.brightness || 0,
      contrast: options.contrast || 0,
    };

    const outBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const timer = globalThis.setTimeout(() => {
        if (pending.delete(id)) {
          if (sharedWorker === worker) {
            try {
              sharedWorker.terminate();
            } catch {
              // ignore termination errors
            }
            sharedWorker = null;
          }
          for (const [, p] of pending) {
            p.reject(new Error("Scanner worker reset after timeout"));
          }
          pending.clear();
          reject(new Error("Scanner worker timed out"));
        }
      }, 15_000);
      pending.set(id, {
        resolve: (buf) => {
          globalThis.clearTimeout(timer);
          resolve(buf);
        },
        reject: (err) => {
          globalThis.clearTimeout(timer);
          reject(err);
        },
      });
      worker.postMessage(req, [srcBuffer]);
    });

    const outCanvas = document.createElement("canvas");
    outCanvas.width = outW;
    outCanvas.height = outH;
    const octx = outCanvas.getContext("2d");
    if (!octx) throw new Error("Output canvas context unavailable");
    const outImgData = new ImageData(new Uint8ClampedArray(outBuffer), outW, outH);
    octx.putImageData(outImgData, 0, 0);
    return outCanvas;
  } catch {
    return warpAndEnhanceDocument(img, corners, outW, outH, options);
  }
}
