/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState, useEffect } from "react";
import { Camera, RefreshCw, X, Check, Aperture, FlipHorizontal2 } from "lucide-react";

interface CameraCaptureProps {
  onCapture: (imageBase64: string) => void;
  onClose: () => void;
}

export const CameraCapture: React.FC<CameraCaptureProps> = ({ onCapture, onClose }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const isMountedRef = useRef(true);
  const cameraStartSeqRef = useRef(0);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [isStreamReady, setIsStreamReady] = useState(false);
  const [isMirrored, setIsMirrored] = useState(true);
  const [capturedImage, setCapturedImage] = useState<string | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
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
        height: { ideal: 720 },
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
        setIsMirrored(true);
      }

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
      if (ev.key === "Escape") {
        onClose();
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

  const handleCapture = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (isMirrored) {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.95);
    setCapturedImage(dataUrl);
    stopCamera();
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

  const handleSwitchCamera = () => {
    if (devices.length < 2) return;
    const currentIndex = devices.findIndex((d) => d.deviceId === selectedDeviceId);
    const nextIndex = (currentIndex + 1) % devices.length;
    const nextId = devices[nextIndex].deviceId;
    setSelectedDeviceId(nextId);
    startCamera(nextId);
  };

  return (
    <div
      id="camera-capture-modal"
      className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-zinc-950 text-white rounded-2xl max-w-2xl w-full border border-zinc-800 shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-zinc-800">
          <div className="flex items-center gap-2">
            <Camera className="w-5 h-5 text-amber-500" />
            <span className="font-bold text-sm tracking-wide">Live Studio Camera / कैमरा कैप्चर</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close camera modal"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Viewport Area */}
        <div className="relative aspect-video bg-black flex items-center justify-center overflow-hidden">
          {loading && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-black">
              <RefreshCw className="w-8 h-8 text-amber-500 animate-spin" />
              <span className="text-xs text-zinc-400">Opening camera stream...</span>
            </div>
          )}

          {error && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center p-6 text-center bg-zinc-900 gap-4">
              <span className="text-sm text-red-400 font-semibold max-w-md">{error}</span>
              <button
                type="button"
                onClick={() => startCamera(selectedDeviceId)}
                className="py-2 px-4 bg-amber-600 hover:bg-amber-500 text-white font-bold rounded-lg text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Retry Access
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
              <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                <div className="w-56 h-76 border-2 border-dashed border-amber-400/70 rounded-[50%/60%_60%_40%_40%] flex flex-col items-center justify-center relative">
                  <div className="absolute top-[40%] left-0 right-0 border-t border-dotted border-amber-400/50" />
                  <div className="absolute bottom-[20%] text-[10px] font-semibold text-amber-300 bg-black/65 px-2 py-0.5 rounded">
                    Chin / थुड्डी
                  </div>
                  <div className="absolute top-[34%] text-[10px] font-semibold text-amber-300 bg-black/65 px-2 py-0.5 rounded">
                    Eye Level / आँखें
                  </div>
                </div>

                <div className="absolute bottom-4 left-0 right-0 text-center">
                  <span className="text-[11px] font-medium tracking-wide text-white/95 bg-black/80 py-1.5 px-3 rounded-full inline-block backdrop-blur-xs">
                    Align your face within the yellow dotted guides
                  </span>
                </div>
              </div>
            </>
          ) : (
            <img src={capturedImage} className="w-full h-full object-cover" alt="Captured portrait" />
          )}
        </div>

        {/* Footer actions */}
        <div className="p-4 border-t border-zinc-800 flex flex-wrap items-center justify-between gap-2 bg-zinc-900/50">
          <div className="text-xs text-zinc-400 font-medium">
            {!capturedImage ? "Camera stream active." : "Verify snapshot capture."}
          </div>

          <div className="flex items-center gap-2">
            {!capturedImage ? (
              <>
                <button
                  type="button"
                  onClick={() => setIsMirrored((prev) => !prev)}
                  title="Toggle horizontal mirror"
                  className={`p-2.5 rounded-xl border transition-colors flex items-center gap-1.5 text-xs font-semibold cursor-pointer ${
                    isMirrored
                      ? "border-amber-500/60 bg-amber-500/15 text-amber-300"
                      : "border-zinc-700 text-zinc-300 hover:text-white hover:bg-zinc-800"
                  }`}
                >
                  <FlipHorizontal2 className="w-4 h-4" /> Mirror
                </button>
                {devices.length > 1 && (
                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    className="p-2.5 rounded-xl border border-zinc-700 text-zinc-300 hover:text-white hover:bg-zinc-800 transition-colors flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" /> Switch Camera
                  </button>
                )}
                <button
                  type="button"
                  disabled={loading || !!error || !isStreamReady}
                  onClick={handleCapture}
                  className="py-2.5 px-5 bg-amber-600 hover:bg-amber-500 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-md hover:shadow-amber-600/20 transition-all cursor-pointer disabled:opacity-50"
                >
                  <Aperture className="w-4 h-4 animate-spin-slow" /> Capture Snapshot / फोटो खींचें
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleRetake}
                  className="py-2.5 px-4 border border-zinc-700 text-zinc-300 hover:text-white hover:bg-zinc-800 rounded-xl text-xs font-semibold transition-all cursor-pointer"
                >
                  Retake Photo / दोबारा लें
                </button>
                <button
                  type="button"
                  onClick={handleConfirm}
                  className="py-2.5 px-5 bg-gradient-to-r from-emerald-600 to-green-600 hover:from-emerald-500 hover:to-green-500 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-md hover:shadow-green-600/20 transition-all cursor-pointer"
                >
                  <Check className="w-4 h-4" /> Import Captured Photo
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
