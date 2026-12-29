/**
 * Lists row entrance/exit motion helpers. The reduced-motion preference is
 * always read at call time (insertion for entrance, removal for exit), so a
 * mid-session OS preference change is honoured.
 */

export const ROW_ENTRANCE_DURATION_MS = 140;
export const ROW_EXIT_DURATION_MS = 160;

export type RowEntranceConfig = {
  opacity: number;
  transform: string;
  duration: number;
  easing: string;
};

export type RowExitConfig = {
  opacity: number;
  height: string;
  paddingTop: string;
  paddingBottom: string;
  borderBottomWidth: string;
  duration: number;
  easing: string;
};

export const ROW_ENTRANCE_CONFIG: RowEntranceConfig = {
  opacity: 0,
  transform: "translateY(4px)",
  duration: ROW_ENTRANCE_DURATION_MS,
  easing: "ease-out",
};

export const ROW_EXIT_CONFIG: RowExitConfig = {
  opacity: 0,
  height: "0px",
  paddingTop: "0px",
  paddingBottom: "0px",
  borderBottomWidth: "0px",
  duration: ROW_EXIT_DURATION_MS,
  easing: "ease-in",
};

export function prefersReducedMotion(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function rowEntranceKeyframes(): Keyframe[] {
  return [
    { opacity: ROW_ENTRANCE_CONFIG.opacity, transform: ROW_ENTRANCE_CONFIG.transform },
    {},
  ];
}

export function rowExitKeyframes(): Keyframe[] {
  return [
    {},
    {
      opacity: ROW_EXIT_CONFIG.opacity,
      height: ROW_EXIT_CONFIG.height,
      paddingTop: ROW_EXIT_CONFIG.paddingTop,
      paddingBottom: ROW_EXIT_CONFIG.paddingBottom,
      borderBottomWidth: ROW_EXIT_CONFIG.borderBottomWidth,
    },
  ];
}

export interface AnimatableElement {
  animate: (
    keyframes: Keyframe[],
    options: KeyframeAnimationOptions,
  ) => Animation;
}

export function playRowEntrance(
  element: AnimatableElement | null | undefined,
): Animation | null {
  if (!element || typeof element.animate !== "function" || prefersReducedMotion()) {
    return null;
  }
  try {
    return element.animate(rowEntranceKeyframes(), {
      duration: ROW_ENTRANCE_CONFIG.duration,
      easing: ROW_ENTRANCE_CONFIG.easing,
      fill: "backwards",
    });
  } catch {
    return null;
  }
}

export function playRowExit(element: HTMLElement | null | undefined): Animation | null {
  if (!element || typeof element.animate !== "function" || prefersReducedMotion()) {
    return null;
  }
  try {
    const rect = element.getBoundingClientRect?.();
    if (rect && rect.height > 0) {
      element.style.height = `${rect.height}px`;
    }
    element.style.overflow = "hidden";
    element.style.pointerEvents = "none";
    return element.animate(rowExitKeyframes(), {
      duration: ROW_EXIT_CONFIG.duration,
      easing: ROW_EXIT_CONFIG.easing,
      fill: "forwards",
    });
  } catch {
    return null;
  }
}
