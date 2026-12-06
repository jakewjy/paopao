import { useEffect, useRef, useState } from "react";
import jsQR from "jsqr";
import { Icon } from "./Icon";

type Props = {
  open: boolean;
  /** 扫码成功，返回邀请码字符串 */
  onResult: (code: string) => void;
  onClose: () => void;
};

type ScanState =
  | { kind: "idle" }
  | { kind: "requesting" }
  | { kind: "scanning" }
  | { kind: "error"; message: string };

/**
 * 扫码弹窗。
 *
 * 两种方式：
 * 1. 摄像头实时扫码（getUserMedia + jsQR）
 * 2. 上传二维码图片识别（input[type=file] + jsQR）
 *
 * 成功后把识别到的邀请码交给外层，由外层走正常绑定流程。
 */
export function ScanCodeModal({ open, onResult, onClose }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [state, setState] = useState<ScanState>({ kind: "idle" });
  const [mode, setMode] = useState<"camera" | "upload">("camera");
  const [torchOn, setTorchOn] = useState(false);

  const stopCamera = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      setState({ kind: "idle" });
      return;
    }

    if (mode !== "camera") return;

    let cancelled = false;

    const start = async () => {
      setState({ kind: "requesting" });
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        setState({ kind: "scanning" });
        tick();
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.name === "NotAllowedError"
              ? "摄像头权限被拒绝，请在浏览器设置里允许访问"
              : err.name === "NotFoundError"
                ? "没找到可用的摄像头"
                : err.message
            : "摄像头启动失败";
        setState({ kind: "error", message: msg });
      }
    };

    start();

    const tick = () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState !== 2) {
        rafRef.current = requestAnimationFrame(tick);
        return;
      }

      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (vw === 0 || vh === 0) {
        rafRef.current = requestAnimationFrame(tick);
        return;
      }

      canvas.width = vw;
      canvas.height = vh;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        rafRef.current = requestAnimationFrame(tick);
        return;
      }
      ctx.drawImage(video, 0, 0, vw, vh);

      try {
        const imageData = ctx.getImageData(0, 0, vw, vh);
        const result = jsQR(imageData.data, vw, vh, {
          inversionAttempts: "dontInvert",
        });
        if (result && result.data) {
          stopCamera();
          onResult(result.data.trim());
          return;
        }
      } catch {
        // 解码失败忽略，下一帧继续
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, mode, onResult]);

  const handleFile = async (file: File) => {
    setState({ kind: "requesting" });
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("图片加载失败"));
        img.src = URL.createObjectURL(file);
      });

      const canvas = canvasRef.current ?? document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("无法创建画布");
      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const result = jsQR(imageData.data, canvas.width, canvas.height);
      URL.revokeObjectURL(img.src);

      if (result && result.data) {
        onResult(result.data.trim());
      } else {
        setState({
          kind: "error",
          message: "没在图片里找到二维码，换一张试试？",
        });
      }
    } catch (err) {
      setState({
        kind: "error",
        message: err instanceof Error ? err.message : "识别失败",
      });
    }
  };

  if (!open) return null;

  return (
    <div className="scan-modal" role="dialog" aria-modal="true">
      <div className="scan-modal-mask" onClick={onClose} />
      <div className="scan-modal-body">
        <div className="scan-modal-head">
          <div className="scan-modal-title">
            <Icon name="camera" size={16} />
            <span>扫一扫</span>
          </div>
          <button
            className="icon-btn soft"
            onClick={onClose}
            aria-label="关闭"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        <div className="scan-mode-switch">
          <button
            className={`scan-mode-btn${mode === "camera" ? " active" : ""}`}
            onClick={() => setMode("camera")}
          >
            <Icon name="camera" size={13} />
            <span>摄像头</span>
          </button>
          <button
            className={`scan-mode-btn${mode === "upload" ? " active" : ""}`}
            onClick={() => {
              stopCamera();
              setMode("upload");
              setState({ kind: "idle" });
            }}
          >
            <Icon name="image" size={13} />
            <span>上传图片</span>
          </button>
        </div>

        <div className="scan-viewport">
          {mode === "camera" ? (
            <>
              <video ref={videoRef} className="scan-video" playsInline muted />
              <canvas ref={canvasRef} className="scan-hidden-canvas" />
              <div className="scan-overlay">
                <div className="scan-frame">
                  <div className="scan-corner tl" />
                  <div className="scan-corner tr" />
                  <div className="scan-corner bl" />
                  <div className="scan-corner br" />
                  <div className="scan-scanline" />
                </div>
              </div>
              {state.kind === "requesting" && (
                <div className="scan-status">正在启动摄像头…</div>
              )}
              {state.kind === "error" && (
                <div className="scan-status scan-error">{state.message}</div>
              )}
              {state.kind === "scanning" && (
                <div className="scan-hint">把二维码对准框框里</div>
              )}
            </>
          ) : (
            <>
              <canvas ref={canvasRef} className="scan-hidden-canvas" />
              <label className="scan-upload">
                <input
                  type="file"
                  accept="image/*"
                  className="scan-file-input"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFile(f);
                    e.target.value = "";
                  }}
                />
                <div className="scan-upload-content">
                  <Icon name="image" size={32} />
                  <span>点一下选一张二维码图片</span>
                  <small>从聊天记录截图、相册里选都行</small>
                </div>
              </label>
              {state.kind === "error" && (
                <div className="scan-status scan-error">{state.message}</div>
              )}
              {state.kind === "requesting" && (
                <div className="scan-status">识别中…</div>
              )}
            </>
          )}
        </div>

        <div className="scan-footer-tip">
          💡 扫到的是邀请码，会自动帮你填进去
        </div>
      </div>
    </div>
  );
}
