"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type FocusEvent as ReactFocusEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

export const TOOLTIP_OPEN_DELAY_MS = 250;
const TOOLTIP_GROUP_TIMEOUT_MS = 400;

interface TooltipGroupState {
  isWarm(): boolean;
  opened(token: symbol, close: () => void): void;
  closed(token: symbol): void;
  dispose(): void;
}

function createTooltipGroupState(): TooltipGroupState {
  let cooling = false;
  let coolingTimer: ReturnType<typeof setTimeout> | null = null;
  const openClosers = new Map<symbol, () => void>();

  const clearCooling = () => {
    if (coolingTimer !== null) {
      clearTimeout(coolingTimer);
      coolingTimer = null;
    }
  };

  return {
    isWarm() {
      return cooling || openClosers.size > 0;
    },
    opened(token, close) {
      clearCooling();
      cooling = true;
      const previous = [...openClosers.values()];
      openClosers.clear();
      openClosers.set(token, close);
      for (const closePrevious of previous) closePrevious();
    },
    closed(token) {
      if (!openClosers.delete(token)) return;
      if (openClosers.size > 0) return;
      cooling = true;
      clearCooling();
      coolingTimer = setTimeout(() => {
        coolingTimer = null;
        cooling = false;
      }, TOOLTIP_GROUP_TIMEOUT_MS);
    },
    dispose() {
      clearCooling();
      openClosers.clear();
    },
  };
}

const TooltipGroupContext = createContext<TooltipGroupState | null>(null);

/** Keeps sibling trigger tooltips warm so swaps open instantly without a fade. */
export function TooltipGroup({ children }: { children: ReactNode }) {
  const [group] = useState<TooltipGroupState>(createTooltipGroupState);
  useEffect(
    () => () => group.dispose(),
    [group],
  );
  return (
    <TooltipGroupContext.Provider value={group}>
      {children}
    </TooltipGroupContext.Provider>
  );
}

type TooltipProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "title" | "label"
> & {
  /** Tooltip text shown in the portaled popup. */
  label: string;
};

/**
 * Client-safe local tooltip trigger for icon/text buttons. The button keeps
 * its own accessible name; the visual popup portals lazily to document.body on
 * first open and stays mounted for exit/swap behaviour.
 */
export function Tooltip({
  label,
  children,
  onPointerEnter,
  onPointerLeave,
  onFocus,
  onBlur,
  onPointerDown,
  ...buttonProps
}: TooltipProps) {
  const group = useContext(TooltipGroupContext);
  const [token] = useState(() => Symbol("tooltip"));
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const [mounted, setMounted] = useState(false);
  const openRef = useRef(false);
  const triggerRef = useRef<HTMLElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const pinnedRowRef = useRef<HTMLElement | null>(null);
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoveringRef = useRef(false);
  const suppressedRef = useRef(false);

  const clearOpenTimer = useCallback(() => {
    if (openTimerRef.current !== null) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
  }, []);

  const hide = useCallback(() => {
    clearOpenTimer();
    if (!openRef.current) return;
    openRef.current = false;
    setOpen(false);
    setInstant(false);
    if (group) group.closed(token);
    const row = pinnedRowRef.current;
    if (row) {
      row.removeAttribute("data-tooltip-open");
      pinnedRowRef.current = null;
    }
  }, [clearOpenTimer, group, token]);

  const show = useCallback(
    (instantChange: boolean) => {
      clearOpenTimer();
      if (openRef.current) return;
      openRef.current = true;
      setMounted(true);
      setInstant(instantChange);
      setOpen(true);
      if (group) group.opened(token, hide);
      const row = triggerRef.current?.closest<HTMLElement>("[data-item-id]") ?? null;
      if (row) {
        pinnedRowRef.current = row;
        row.setAttribute("data-tooltip-open", "");
      }
    },
    [clearOpenTimer, group, hide, token],
  );

  const positionPopup = useCallback(() => {
    const popup = popupRef.current;
    const trigger = triggerRef.current;
    if (!popup || !trigger || typeof window === "undefined") return;
    const triggerRect = trigger.getBoundingClientRect();
    const popupRect = popup.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const half = popupRect.width / 2;
    const left = Math.min(
      Math.max(8, triggerRect.left + triggerRect.width / 2 - half),
      Math.max(8, viewportWidth - popupRect.width - 8),
    );
    let top = triggerRect.top - popupRect.height - 8;
    if (top < 8) top = triggerRect.bottom + 8;
    top = Math.min(Math.max(8, top), Math.max(8, viewportHeight - popupRect.height - 8));
    popup.style.left = `${Math.round(left)}px`;
    popup.style.top = `${Math.round(top)}px`;
  }, []);

  const popupRefCallback = useCallback(
    (node: HTMLDivElement | null) => {
      popupRef.current = node;
      if (node) positionPopup();
    },
    [positionPopup],
  );

  useEffect(
    () => () => {
      clearOpenTimer();
      if (group && openRef.current) group.closed(token);
      const row = pinnedRowRef.current;
      if (row) row.removeAttribute("data-tooltip-open");
      pinnedRowRef.current = null;
    },
    [clearOpenTimer, group, token],
  );

  useEffect(() => {
    if (!open) return undefined;
    positionPopup();
    const onViewportChange = () => positionPopup();
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      hide();
    };
    const onDocumentPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (popupRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      hide();
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onDocumentPointerDown, true);
    return () => {
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onDocumentPointerDown, true);
    };
  }, [open, positionPopup, hide]);

  function handlePointerEnter(event: ReactPointerEvent<HTMLButtonElement>) {
    triggerRef.current = event.currentTarget;
    if (event.pointerType === "touch") return;
    hoveringRef.current = true;
    if (suppressedRef.current || openRef.current) return;
    if (group?.isWarm()) {
      show(true);
      return;
    }
    clearOpenTimer();
    openTimerRef.current = setTimeout(() => {
      openTimerRef.current = null;
      show(false);
    }, TOOLTIP_OPEN_DELAY_MS);
  }

  function handlePointerLeave(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.pointerType === "touch") return;
    hoveringRef.current = false;
    suppressedRef.current = false;
    if (openRef.current) hide();
    else clearOpenTimer();
  }

  function handleFocus(event: ReactFocusEvent<HTMLButtonElement>) {
    triggerRef.current = event.currentTarget;
    if (!event.currentTarget.matches(":focus-visible")) return;
    show(false);
  }

  function handleBlur(event: ReactFocusEvent<HTMLButtonElement>) {
    const related = event.relatedTarget;
    if (
      related instanceof Node &&
      (popupRef.current?.contains(related) || triggerRef.current?.contains(related))
    ) {
      return;
    }
    suppressedRef.current = false;
    hide();
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    triggerRef.current = event.currentTarget;
    if (event.pointerType === "touch") {
      hide();
      return;
    }
    if (hoveringRef.current || document.activeElement === triggerRef.current) {
      suppressedRef.current = true;
    }
    hide();
  }

  return (
    <>
      <button
        {...buttonProps}
        data-state={open ? "open" : "closed"}
        onPointerEnter={(event) => {
          onPointerEnter?.(event);
          if (!event.defaultPrevented) handlePointerEnter(event);
        }}
        onPointerLeave={(event) => {
          onPointerLeave?.(event);
          if (!event.defaultPrevented) handlePointerLeave(event);
        }}
        onFocus={(event) => {
          onFocus?.(event);
          if (!event.defaultPrevented) handleFocus(event);
        }}
        onBlur={(event) => {
          onBlur?.(event);
          if (!event.defaultPrevented) handleBlur(event);
        }}
        onPointerDown={(event) => {
          onPointerDown?.(event);
          if (!event.defaultPrevented) handlePointerDown(event);
        }}
      >
        {children}
      </button>
      {mounted && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={popupRefCallback}
              data-app-tooltip=""
              data-open={open ? "" : undefined}
              data-instant={open && instant ? "" : undefined}
              className="lists-tooltip"
            >
              {label}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
