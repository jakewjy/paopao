/**
 * Shared "physical" motion helpers.
 *
 * Two small pieces live here:
 * - `trackMorphOrigin`: remembers where the last pressed button was, so a modal
 *   can grow out of it like a drop of liquid instead of appearing from nowhere.
 * - `prefersReducedMotion`: every animated surface opts out when the system asks
 *   for less motion; CSS has the same guard, this one is for JS-driven motion.
 */

let lastOrigin: { rect: DOMRect; at: number } | null = null;

/** Install once, from main.tsx. Capture phase so it wins over stopPropagation. */
export function trackMorphOrigin(): void {
  if (typeof window === "undefined") return;
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const button = target.closest(
        "button, [role='button'], a[href], .conversation, .discover-link",
      );
      if (!(button instanceof HTMLElement)) return;
      if (button.closest(".modal-overlay, .photo-lightbox, .lightbox")) return;
      const rect = button.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) return;
      lastOrigin = { rect, at: performance.now() };
    },
    true,
  );
}

/**
 * The rectangle a freshly opened panel should grow from. Returns null when the
 * last press is stale (e.g. a modal opened by a socket event, not a tap) or for
 * keyboard opens, in which case the panel uses the regular scale-in.
 */
export function takeMorphOrigin(): DOMRect | null {
  if (!lastOrigin) return null;
  if (performance.now() - lastOrigin.at > 1100) return null;
  const { rect } = lastOrigin;
  return DOMRect.fromRect({
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  });
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function isSheetViewport(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(max-width: 720px)").matches
  );
}
