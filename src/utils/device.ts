export function isTouchDevice(): boolean {
  // Guard both globals so this is safe to call outside a browser
  // (e.g. SSR or a plain Node test environment).
  const hasTouchStart = typeof window !== 'undefined' && 'ontouchstart' in window;
  const hasTouchPoints =
    typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0;
  return hasTouchStart || hasTouchPoints;
}
