"use client";

import { useEffect, useRef } from "react";

const SIDEBAR_ID = "sidebar-shell-nav";
const TOGGLE_ID = "sidebar-shell-toggle";

/**
 * Phone-only "Listen" toggle wired to the lists sidebar panel. Mirrors
 * remix3test's SidebarToggle: a delegated document click toggles `.is-open`
 * on the sidebar, collapses it after choosing a link, and a breakpoint change
 * clears a stale open state.
 */
export function ListsSidebarToggle() {
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const toggle = buttonRef.current;
    if (!toggle) return undefined;

    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const sidebar = document.getElementById(SIDEBAR_ID);
      if (!sidebar) return;

      if (target.closest("#" + TOGGLE_ID)) {
        const open = sidebar.classList.toggle("is-open");
        document
          .getElementById(TOGGLE_ID)
          ?.setAttribute("aria-expanded", String(open));
        if (open) {
          sidebar
            .querySelector<HTMLElement>("#lists-sidebar-search, a[href], button:not([disabled])")
            ?.focus({ preventScroll: true });
        }
        return;
      }

      // Choosing a destination collapses the open drawer so the content is
      // visible immediately. Only an actual link qualifies: the sidebar also
      // contains row action menus and search controls that must not hide the
      // menu the user just opened.
      if (
        sidebar.classList.contains("is-open") &&
        sidebar.contains(target) &&
        target.closest("a[href]")
      ) {
        sidebar.classList.remove("is-open");
        document
          .getElementById(TOGGLE_ID)
          ?.setAttribute("aria-expanded", "false");
        document.getElementById(TOGGLE_ID)?.focus({ preventScroll: true });
      }
    };

    document.addEventListener("click", onClick);

    const media = window.matchMedia("(max-width: 768px)");
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) return;
      const sidebar = document.getElementById(SIDEBAR_ID);
      const currentToggle = document.getElementById(TOGGLE_ID);
      if (!sidebar || !currentToggle) return;
      sidebar.classList.remove("is-open");
      currentToggle.setAttribute("aria-expanded", "false");
    };
    media.addEventListener("change", onChange);

    toggle.setAttribute("data-sidebar-toggle-ready", "true");

    return () => {
      document.removeEventListener("click", onClick);
      media.removeEventListener("change", onChange);
      toggle.removeAttribute("data-sidebar-toggle-ready");
      const sidebar = document.getElementById(SIDEBAR_ID);
      sidebar?.classList.remove("is-open");
      document
        .getElementById(TOGGLE_ID)
        ?.setAttribute("aria-expanded", "false");
    };
  }, []);

  return (
    <button
      ref={buttonRef}
      id={TOGGLE_ID}
      type="button"
      aria-expanded="false"
      aria-controls={SIDEBAR_ID}
      className="lists-sidebar-toggle"
    >
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        className="size-4"
      >
        <path d="M4 6h16M4 12h16M4 18h16" />
      </svg>
      Listen
    </button>
  );
}
