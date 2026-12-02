import { useEffect, useState } from "react";

/**
 * Mechanical odometer for a number. Each digit is a 0–9 strip translated on a
 * long ease-out curve; the value rolls from 0 on mount, so even a static day
 * count gets a small "counting up" moment when the panel opens.
 */
export function RollingNumber({
  value,
  className = "",
}: {
  value: number;
  className?: string;
}) {
  const target = Math.max(0, Math.floor(Number.isFinite(value) ? value : 0));
  const digits = String(target).split("");
  const [rolled, setRolled] = useState(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setRolled(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  return (
    <span className={`rolling-number${className ? ` ${className}` : ""}`}>
      <span className="sr-only">{target}</span>
      <span className="rolling-number-visual" aria-hidden="true">
        {digits.map((digit, index) => (
          <span className="rolling-digit" key={`${index}-${digits.length}`}>
            <span
              className="rolling-strip"
              style={{ transform: `translateY(${rolled ? -Number(digit) : 0}em)` }}
            >
              {Array.from({ length: 10 }, (_, number) => (
                <span key={number}>{number}</span>
              ))}
            </span>
          </span>
        ))}
      </span>
    </span>
  );
}
