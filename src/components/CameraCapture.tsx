/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState, useEffect } from "react";
import { Modal } from "./ui/Modal";
import {
  Camera,
  RefreshCw,
  X,
  Check,
  Aperture,
  FlipHorizontal2,
  Timer,
  Flashlight,
  CreditCard,
  UserSquare2,
  EyeOff,
} from "lucide-react";

type CameraGuideMode = "passport" | "id-card" | "none";

interface CameraCaptureProps {
  onCapture: (imageBase64: string) => void;
  onClose: () => void;
  defaultGuide?: CameraGuideMode;
}

export const CameraCapture: React.FC<CameraCaptureProps> = ({
  onCapture,
  onClose,
  defaultGuide = "passport",
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);
  const cameraStartSeqRef = useRef(0);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [isStreamReady, setIsStreamReady] = useState(false);
  const [isMirrored, setIsMirrored] = useState(defaultGuide !== "id-card");
  const [guideMode, setGuideMode] = useState<CameraGuideMode>(defaultGuide);
  const [timerDelaySec, setTimerDelaySec] = useState<0 | 3>(0);
  const [countdownSec, setCountdownSec] = useState<number | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const keyboardHandlersRef = useRef<{
    triggerCapture: () => void;
    confirmCapture: () => void;
    canCapture: boolean;
    hasCaptured: boolean;
  }>({
    triggerCapture: () => {},
    confirmCapture: () => {},
    canCapture: false,
    hasCaptured: false,
  });

  const clearCountdown = () => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setCountdownSec(null);
  };

  const stopCamera = () => {
    clearCountdown();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchSupported(false);
    setTorchOn(false);
    setIsStreamReady(false);
  };

  const refreshVideoDevices = async (activeTrackDeviceId?: string) => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const videoDevs = devs.filter((device) => device.kind === "videoinput" && device.deviceId);
      if (!isMountedRef.current) return;
      setDevices(videoDevs);
      if (activeTrackDeviceId) {
        setSelectedDeviceId(activeTrackDeviceId);
      } else if (videoDevs.length > 0 && !selectedDeviceId) {
        setSelectedDeviceId(videoDevs[0].deviceId);
      }
    } catch (err) {
      console.error("Error listing devices", err);
    }
  };

  const startCamera = async (requestedDeviceId?: string) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Camera API is not supported in this browser.");
      setLoading(false);
      return;
    }

    const requestSeq = ++cameraStartSeqRef.current;
    setLoading(true);
    setError(null);
    stopCamera();

    const targetId = requestedDeviceId !== undefined ? requestedDeviceId : selectedDeviceId;

    const requestStream = async (deviceId: string) => {
      const videoConstraints: MediaTrackConstraints = {
        width: { ideal: 1280 },
        height: { ideal: 960 },
      };
      if (deviceId) {
        videoConstraints.deviceId = { exact: deviceId };
      } else {
        videoConstraints.facingMode = { ideal: "user" };
      }
      return navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });
    };

    try {
      let stream: MediaStream;
      try {
        stream = await requestStream(targetId);
      } catch (exactErr) {
        // Fallback to default camera if previously selected deviceId is unavailable/disconnected
        if (targetId) {
          stream = await requestStream("");
        } else {
          throw exactErr;
        }
      }

      if (!isMountedRef.current || requestSeq !== cameraStartSeqRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = stream;

      const videoTrack = stream.getVideoTracks()[0];
      const settings = videoTrack?.getSettings?.();
      const labelLower = (videoTrack?.label || "").toLowerCase();
      if (settings?.facingMode === "environment" || labelLower.includes("back") || labelLower.includes("rear")) {
        setIsMirrored(false);
      } else if (settings?.facingMode === "user" || labelLower.includes("front")) {
        setIsMirrored(defaultGuide !== "id-card");
      }

      const caps = videoTrack?.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
      setTorchSupported(Boolean(caps?.torch));
      setTorchOn(false);

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }

      await refreshVideoDevices(settings?.deviceId);
      if (isMountedRef.current && requestSeq === cameraStartSeqRef.current) {
        setLoading(false);
      }
    } catch (err) {
      console.error("Error accessing camera", err);
      if (isMountedRef.current && requestSeq === cameraStartSeqRef.current) {
        setError(
          "Could not access camera. Please check permissions in your browser or try another device. (कैमरा एक्सेस नहीं हो सका। कृपया परमिशन चेक करें।)"
        );
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    isMountedRef.current = true;
    startCamera("");

    const handleKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.tagName === "BUTTON")
      ) {
        return;
      }
      if (ev.key === " " || ev.key === "Enter") {
        if (keyboardHandlersRef.current.hasCaptured) {
          ev.preventDefault();
          keyboardHandlersRef.current.confirmCapture();
        } else if (keyboardHandlersRef.current.canCapture) {
          ev.preventDefault();
          keyboardHandlersRef.current.triggerCapture();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      isMountedRef.current = false;
      cameraStartSeqRef.current++;
      window.removeEventListener("keydown", handleKeyDown);
      stopCamera();
    };
  }, []);

  // Re-attach live stream reliably after clicking "Retake Photo" once <video> mounts
  useEffect(() => {
    if (!capturedImage && streamRef.current && videoRef.current && videoRef.current.srcObject !== streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [capturedImage, loading]);

  const isMirroredRef = useRef(isMirrored);
  isMirroredRef.current = isMirrored;

  const captureFrameNow = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (isMirroredRef.current) {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.95);
    setCapturedImage(dataUrl);
    stopCamera();
  };

  const handleCaptureClick = () => {
    if (countdownSec !== null) {
      clearCountdown();
      return;
    }
    if (timerDelaySec === 0) {
      captureFrameNow();
      return;
    }
    let remaining: number = timerDelaySec;
    setCountdownSec(remaining);
    countdownTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (!isMountedRef.current) {
        clearCountdown();
        return;
      }
      if (remaining <= 0) {
        clearCountdown();
        captureFrameNow();
      } else {
        setCountdownSec(remaining);
      }
    }, 1000);
  };

  const handleToggleTorch = async () => {
    const videoTrack = streamRef.current?.getVideoTracks()?.[0];
    if (!videoTrack || !torchSupported) return;
    const next = !torchOn;
    try {
      await videoTrack.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleRetake = () => {
    setCapturedImage(null);
    startCamera(selectedDeviceId);
  };

  const handleConfirm = () => {
    if (capturedImage) {
      onCapture(capturedImage);
      onClose();
    }
  };

  keyboardHandlersRef.current = {
    triggerCapture: handleCaptureClick,
    confirmCapture: handleConfirm,
    canCapture: !loading && !error && isStreamReady && !capturedImage,
    hasCaptured: Boolean(capturedImage),
  };

  const handleSwitchCamera = () => {
    if (devices.length < 2) return;
    const currentIndex = devices.findIndex((d) => d.deviceId === selectedDeviceId);
    const nextIndex = (currentIndex + 1) % devices.length;
    const nextId = devices[nextIndex].deviceId;
    setSelectedDeviceId(nextId);
    startCamera(nextId);
  };

  return (
    <Modal
      open
      onClose={onClose}
      labelledBy="camera-capture-title"
      initialFocus="panel"
      panelId="camera-capture-modal"
      overlayClassName="items-center justify-center bg-black/85 p-2 sm:p-4"
      panelClassName="bg-zinc-950 text-white rounded-2xl max-w-2xl w-full border border-zinc-800 shadow-2xl overflow-hidden flex flex-col max-h-[96dvh]"
    >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-3.5 py-3 border-b border-zinc-800 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Camera className="w-4 h-4 sm:w-5 sm:h-5 text-amber-500 shrink-0" aria-hidden="true" />
            <h2 id="camera-capture-title" className="font-bold text-xs sm:text-sm tracking-wide truncate">
              Live Studio Camera / कैमरा कैप्चर
            </h2>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!capturedImage && (
              <div
                className="flex items-center rounded-lg bg-zinc-900 border border-zinc-800 p-0.5"
                role="group"
                aria-label="Camera framing guide"
              >
                <button
                  type="button"
                  onClick={() => setGuideMode("passport")}
                  aria-label="Passport face guide"
                  aria-pressed={guideMode === "passport"}
                  title="Passport Face Guide"
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                    guideMode === "passport"
                      ? "bg-amber-500/20 text-amber-300"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <UserSquare2 className="w-3 h-3" />
                  <span className="hidden sm:inline">Passport</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGuideMode("id-card")}
                  aria-label="CR80 ID card frame"
                  aria-pressed={guideMode === "id-card"}
                  title="CR80 ID Card Frame"
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                    guideMode === "id-card"
                      ? "bg-amber-500/20 text-amber-300"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <CreditCard className="w-3 h-3" />
                  <span className="hidden sm:inline">ID Card</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGuideMode("none")}
                  aria-label="Hide framing guide"
                  aria-pressed={guideMode === "none"}
                  title="Hide framing guide"
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                    guideMode === "none"
                      ? "bg-zinc-800 text-white"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <EyeOff className="w-3 h-3" />
                  <span className="hidden sm:inline">Off</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close camera modal"
              className="flex h-11 w-11 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Viewport Area — Portrait-friendly on mobile, wide 16:9 on desktop */}
        <div className="relative aspect-[3/4] sm:aspect-video max-h-[62dvh] sm:max-h-none bg-black flex items-center justify-center overflow-hidden">
          {loading && (
            <div
              role="status"
              aria-live="polite"
              className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-black"
            >
              <RefreshCw className="w-8 h-8 text-amber-500 animate-spin" aria-hidden="true" />
              <span className="text-xs text-zinc-400">Opening camera stream...</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="absolute inset-0 z-10 flex flex-col items-center justify-center p-6 text-center bg-zinc-900 gap-4"
            >
              <span className="text-sm text-red-400 font-semibold max-w-md">{error}</span>
              <button
                type="button"
                onClick={() => startCamera(selectedDeviceId)}
                className="min-h-[40px] py-2 px-4 bg-amber-700 hover:bg-amber-800 text-white font-bold rounded-lg text-xs flex items-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-900"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Retry Access
              </button>
            </div>
          )}

          {/* Video stream feed */}
          {!capturedImage ? (
            <>
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                onLoadedMetadata={() => setIsStreamReady(true)}
                className={`w-full h-full object-cover ${isMirrored ? "transform -scale-x-100" : ""}`}
              />

              {/* AR Guidelines Overlay on camera */}
              {guideMode === "passport" && (
                <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                  <div className="w-48 h-64 sm:w-56 sm:h-76 border-2 border-dashed border-amber-400/75 rounded-[50%/60%_60%_40%_40%] flex flex-col items-center justify-center relative">
                    <div className="absolute top-[40%] left-0 right-0 border-t border-dotted border-amber-400/50" />
                    <div className="absolute bottom-[20%] text-[11px] font-semibold text-amber-300 bg-black/65 px-2 py-0.5 rounded">
                      Chin / थुड्डी
                    </div>
                    <div className="absolute top-[34%] text-[11px] font-semibold text-amber-300 bg-black/65 px-2 py-0.5 rounded">
                      Eye Level / आँखें
                    </div>
                  </div>
                  <div className="absolute bottom-3 left-2 right-2 text-center">
                    <span className="text-[11px] font-medium tracking-wide text-white/95 bg-black/80 py-1 px-3 rounded-lg inline-block backdrop-blur-xs">
                      Align face within the yellow guide
                    </span>
                  </div>
                </div>
              )}

              {guideMode === "id-card" && (
                <div className="absolute inset-0 pointer-events-none flex items-center justify-center p-6">
                  <div className="w-[86%] max-w-md aspect-[1.585/1] border-2 border-dashed border-emerald-400/85 rounded-xl relative shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]">
                    <div className="absolute -top-0.5 -left-0.5 w-5 h-5 border-t-4 border-l-4 border-emerald-400 rounded-tl-lg" />
                    <div className="absolute -top-0.5 -right-0.5 w-5 h-5 border-t-4 border-r-4 border-emerald-400 rounded-tr-lg" />
                    <div className="absolute -bottom-0.5 -left-0.5 w-5 h-5 border-b-4 border-l-4 border-emerald-400 rounded-bl-lg" />
                    <div className="absolute -bottom-0.5 -right-0.5 w-5 h-5 border-b-4 border-r-4 border-emerald-400 rounded-br-lg" />
                  </div>
                  <div className="absolute bottom-3 left-2 right-2 text-center">
                    <span className="text-[11px] font-medium tracking-wide text-white/95 bg-black/80 py-1 px-3 rounded-lg inline-block backdrop-blur-xs">
                      Place Aadhaar / PAN / Voter ID flat inside the green frame
                    </span>
                  </div>
                </div>
              )}

              {/* 3-Second Self-Timer Countdown Overlay */}
              {countdownSec !== null && (
                <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/35 pointer-events-none">
                  <span className="text-7xl font-black text-amber-400 drop-shadow-[0_4px_20px_rgba(0,0,0,0.9)] tabular-nums">
                    {countdownSec}
                  </span>
                  <span className="mt-2 text-xs font-semibold text-white bg-black/75 px-3 py-1 rounded-lg">
                    Hold still...
                  </span>
                </div>
              )}
            </>
          ) : (
            <img src={capturedImage} className="w-full h-full object-cover" alt="Captured portrait" />
          )}
        </div>

        {/* Footer actions */}
        <div className="p-3 sm:p-4 border-t border-zinc-800 flex flex-wrap items-center justify-between gap-2 bg-zinc-900/50 shrink-0">
          <div className="text-[11px] sm:text-xs text-zinc-400 font-medium hidden sm:block">
            {!capturedImage
              ? countdownSec !== null
                ? `Capturing in ${countdownSec}s...`
                : "Camera stream active."
              : "Verify snapshot capture."}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2 w-full sm:w-auto">
            {!capturedImage ? (
              <>
                <button
                  type="button"
                  onClick={() => setTimerDelaySec((prev) => (prev === 0 ? 3 : 0))}
                  title="Toggle 3-second self-timer"
                  className={`p-2 sm:p-2.5 rounded-xl border transition-colors flex items-center gap-1 text-xs font-semibold cursor-pointer ${
                    timerDelaySec === 3
                      ? "border-amber-500/60 bg-amber-500/15 text-amber-300"
                      : "border-zinc-700 text-zinc-300 hover:text-white hover:bg-zinc-800"
                  }`}
                >
                  <Timer className="w-4 h-4" />
                  <span>{timerDelaySec === 3 ? "3s" : "0s"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsMirrored((prev) => !prev)}
                  aria-label="Toggle horizontal mirror"
                  aria-pressed={isMirrored}
                  title="Toggle horizontal mirror"
                  className={`p-2 sm:p-2.5 rounded-xl border transition-colors flex items-center gap-1 text-xs font-semibold cursor-pointer ${
                    isMirrored
                      ? "border-amber-500/60 bg-amber-500/15 text-amber-300"
                      : "border-zinc-700 text-zinc-300 hover:text-white hover:bg-zinc-800"
                  }`}
                >
                  <FlipHorizontal2 className="w-4 h-4" />
                  <span className="hidden sm:inline">Mirror</span>
                </button>
                {torchSupported && (
                  <button
                    type="button"
                    onClick={handleToggleTorch}
                    aria-label="Toggle camera flash or torch"
                    aria-pressed={torchOn}
                    title="Toggle camera flash/torch"
                    className={`p-2 sm:p-2.5 rounded-xl border transition-colors flex items-center gap-1 text-xs font-semibold cursor-pointer ${
                      torchOn
                        ? "border-amber-500/60 bg-amber-500/20 text-amber-300"
                        : "border-zinc-700 text-zinc-300 hover:text-white hover:bg-zinc-800"
                    }`}
                  >
                    <Flashlight className="w-4 h-4" />
                  </button>
                )}
                {devices.length > 1 && (
                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    aria-label="Switch front or rear camera"
                    title="Switch front/rear camera"
                    className="p-2 sm:p-2.5 rounded-xl border border-zinc-700 text-zinc-300 hover:text-white hover:bg-zinc-800 transition-colors flex items-center gap-1 text-xs font-semibold cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span className="hidden sm:inline">Switch</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={loading || !!error || !isStreamReady}
                  onClick={handleCaptureClick}
                  className="flex-1 sm:flex-initial py-2.5 px-4 sm:px-5 bg-amber-700 hover:bg-amber-800 text-white font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-md hover:shadow-amber-600/20 transition-all cursor-pointer disabled:opacity-50"
                >
                  <Aperture className="w-4 h-4 animate-spin-slow" />
                  <span>
                    {countdownSec !== null
                      ? `Cancel (${countdownSec}s)`
                      : timerDelaySec === 3
                      ? "Capture (3s)"
                      : "Capture / फोटो खींचें"}
                  </span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleRetake}
                  className="flex-1 sm:flex-initial py-2.5 px-4 border border-zinc-700 text-zinc-300 hover:text-white hover:bg-zinc-800 rounded-xl text-xs font-semibold transition-all cursor-pointer"
                >
                  Retake / दोबारा लें
                </button>
                <button
                  type="button"
                  onClick={handleConfirm}
                  className="flex-1 sm:flex-initial py-2.5 px-5 bg-gradient-to-r from-emerald-600 to-green-600 hover:from-emerald-500 hover:to-green-500 text-white font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-md hover:shadow-green-600/20 transition-all cursor-pointer"
                >
                  <Check className="w-4 h-4" /> Import Photo
                </button>
              </>
            )}
          </div>
        </div>
    </Modal>
  );
};
