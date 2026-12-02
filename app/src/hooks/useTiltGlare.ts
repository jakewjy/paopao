import { useCallback, useEffect, useState } from "react";
import { prefersReducedMotion } from "../motion.ts";

type TiltOptions = {
  /** Maximum rotation in degrees on each axis. */
  max?: number;
  /** Touch needs a slightly stronger response because there is no hover. */
  touchBoost?: number;
};

/**
 * Turns a surface into a physical card: pointer movement tilts it in 3D and
 * moves a specular highlight (the `.tilt-glare` child) with the finger.
 *
 * Values are written as CSS custom properties so the browser can interpolate
 * them with a spring easing when the pointer leaves — no React re-renders while
 * the finger is moving.
 */
export function useTiltGlare<T extends HTMLElement>({
  max = 5,
  touchBoost = 1.35,
}: TiltOptions = {}) {
  const [node, setNode] = useState<T | null>(null);
  const ref = useCallback((element: T | null) => setNode(element), []);

  useEffect(() => {
    const element = node;
    if (!element || prefersReducedMotion()) return;

    let rect = element.getBoundingClientRect();
    let pointerType = "mouse";
    let pressed = false;
    let frame = 0;
    let targetX = 0;
    let targetY = 0;

    const apply = () => {
      frame = 0;
      element.style.setProperty("--tilt-rx", `${targetX.toFixed(3)}deg`);
      element.style.setProperty("--tilt-ry", `${targetY.toFixed(3)}deg`);
    };

    const move = (event: PointerEvent) => {
      pointerType = event.pointerType;
      const width = rect.width || 1;
      const height = rect.height || 1;
      const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / width));
      const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / height));
      const boost = pointerType === "touch" ? touchBoost : 1;
      targetX = -(y - 0.5) * 2 * max * boost;
      targetY = (x - 0.5) * 2 * max * boost;
      element.style.setProperty("--glare-x", `${(x * 100).toFixed(1)}%`);
      element.style.setProperty("--glare-y", `${(y * 100).toFixed(1)}%`);
      element.style.setProperty("--glare-o", pointerType === "touch" ? "0.72" : "0.5");
      element.classList.add("is-tilting");
      if (!frame) frame = window.requestAnimationFrame(apply);
    };

    const measure = () => {
      rect = element.getBoundingClientRect();
    };

    const down = (event: PointerEvent) => {
      if (event.pointerType === "touch" || event.pointerType === "pen") {
        pressed = true;
        measure();
        move(event);
      }
    };

    const release = () => {
      pressed = false;
      if (frame) {
        window.cancelAnimationFrame(frame);
        frame = 0;
      }
      element.classList.remove("is-tilting");
      if (pointerType !== "mouse") element.classList.remove("is-hovered");
      element.style.setProperty("--tilt-rx", "0deg");
      element.style.setProperty("--tilt-ry", "0deg");
      element.style.setProperty("--glare-o", "0");
    };

    const enter = () => {
      measure();
      element.classList.add("is-hovered");
    };

    const leave = () => {
      element.classList.remove("is-hovered");
      release();
    };

    element.addEventListener("pointerenter", enter);
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerdown", down);
    element.addEventListener("pointerleave", leave);
    element.addEventListener("pointerup", release);
    element.addEventListener("pointercancel", release);
    window.addEventListener("resize", measure);

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      element.removeEventListener("pointerenter", enter);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("pointerleave", leave);
      element.removeEventListener("pointerup", release);
      element.removeEventListener("pointercancel", release);
      window.removeEventListener("resize", measure);
    };
  }, [node, max, touchBoost]);

  return ref;
}

/**
 * Magnetic children: writes `--magnet-x/-y` on the container, the element that
 * should follow the pointer reads them. Used by the small heart in the couple
 * hero so it drifts toward the finger and springs back.
 */
export function useMagnetic<T extends HTMLElement>(strength = 9) {
  const [node, setNode] = useState<T | null>(null);
  const ref = useCallback((element: T | null) => setNode(element), []);

  useEffect(() => {
    const element = node;
    if (!element || prefersReducedMotion()) return;
    let frame = 0;
    let x = 0;
    let y = 0;

    const apply = () => {
      frame = 0;
      element.style.setProperty("--magnet-x", `${x.toFixed(2)}px`);
      element.style.setProperty("--magnet-y", `${y.toFixed(2)}px`);
    };

    const move = (event: PointerEvent) => {
      const rect = element.getBoundingClientRect();
      const nx = (event.clientX - rect.left) / (rect.width || 1) - 0.5;
      const ny = (event.clientY - rect.top) / (rect.height || 1) - 0.5;
      x = Math.max(-1, Math.min(1, nx * 2)) * strength;
      y = Math.max(-1, Math.min(1, ny * 2)) * strength;
      if (!frame) frame = window.requestAnimationFrame(apply);
    };

    const reset = () => {
      x = 0;
      y = 0;
      if (!frame) frame = window.requestAnimationFrame(apply);
    };

    const down = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") move(event);
    };

    element.addEventListener("pointermove", move);
    element.addEventListener("pointerdown", down);
    element.addEventListener("pointerleave", reset);
    element.addEventListener("pointerup", reset);
    element.addEventListener("pointercancel", reset);

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("pointerleave", reset);
      element.removeEventListener("pointerup", reset);
      element.removeEventListener("pointercancel", reset);
    };
  }, [node, strength]);

  return ref;
}
