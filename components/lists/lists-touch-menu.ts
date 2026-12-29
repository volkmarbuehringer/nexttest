"use client";

import { useEffect, useRef } from "react";

/**
 * Mirrors remix3test's touchOnlyMenuItem: actions that already exist as
 * visible toolbar controls on wide viewports only fold into the "…" menu on
 * narrow/touch layouts. The `hidden` property (not CSS display) is kept in
 * sync so closed items never enter the keyboard rotation.
 */
export function useTouchOnlyMenuItem<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const media = window.matchMedia("(max-width: 768px)");
    const sync = () => {
      node.hidden = !media.matches;
    };
    sync();
    media.addEventListener("change", sync);
    return () => {
      media.removeEventListener("change", sync);
      node.hidden = false;
    };
  }, []);
  return ref;
}
