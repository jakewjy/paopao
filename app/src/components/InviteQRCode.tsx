import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";

type Props = {
  /** 要编码进二维码的邀请码 */
  code: string;
  /** 当前关系模式的主色（用于二维码前景色和装饰） */
  accent?: string;
  /** 二维码下方显示的文字（默认显示邀请码本身） */
  displayText?: string;
};

/**
 * 邀请码二维码卡片。
 *
 * 把 6 位邀请码编码成二维码（带装饰），用于面对面扫码绑定。
 * 生成时用 qrcode 库直接绘到 canvas，不走图片加载——首帧就可用。
 */
export function InviteQRCode({ code, accent = "#d23662", displayText }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState(180);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !code) return;

    const render = () => {
      const dpr = window.devicePixelRatio || 1;
      const cssSize = size;
      canvas.width = cssSize * dpr;
      canvas.height = cssSize * dpr;
      canvas.style.width = `${cssSize}px`;
      canvas.style.height = `${cssSize}px`;

      QRCode.toCanvas(
        canvas,
        code,
        {
          width: cssSize * dpr,
          margin: 2,
          color: {
            dark: accent,
            light: "#ffffff",
          },
          errorCorrectionLevel: "M",
        },
        (err) => {
          if (err) console.error("QR code render failed:", err);
        },
      );
    };

    render();
  }, [code, accent, size]);

  useEffect(() => {
    const updateSize = () => {
      if (window.innerWidth <= 400) setSize(160);
      else setSize(200);
    };
    updateSize();
    window.addEventListener("resize", updateSize);
    return () => window.removeEventListener("resize", updateSize);
  }, []);

  return (
    <div className="invite-qr" data-testid="invite-qrcode">
      <div className="invite-qr-frame">
        <canvas ref={canvasRef} className="invite-qr-canvas" />
        <div className="invite-qr-decoration" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <path
              d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
              fill={accent}
            />
          </svg>
        </div>
      </div>
      <div className="invite-qr-code">{displayText ?? code}</div>
    </div>
  );
}
