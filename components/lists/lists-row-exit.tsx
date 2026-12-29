"use client";

import { createContext, useContext, useLayoutEffect, useRef } from "react";
import { UNTITLED_LIST_LABEL, type ListItem } from "@/lib/list-types";
import { playRowExit } from "@/lib/lists-motion";

export type ListsExitRegistrar = (items: readonly ListItem[]) => void;

export const ListsExitContext = createContext<ListsExitRegistrar | null>(null);

export function useListsExitRegistrar(): ListsExitRegistrar | null {
  return useContext(ListsExitContext);
}

/** Non-interactive row retained briefly while its exit animation collapses it. */
export function ListsExitingRow({ item }: { item: ListItem }) {
  const rowRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = rowRef.current;
    if (!node) return undefined;
    const animation = playRowExit(node);
    return () => {
      animation?.cancel();
    };
  }, []);

  const done = item.done === true;
  const isNested = item.kind === "list";
  return (
    <div
      ref={rowRef}
      data-item-id={item.id}
      data-exiting-item=""
      data-item-kind={isNested ? "list" : undefined}
      aria-hidden="true"
      role="presentation"
      className="lists-item-row lists-item-row-exiting"
      style={{ pointerEvents: "none" }}
    >
      <span data-grip="" aria-hidden="true" className="lists-item-grip">
        ⠿
      </span>
      <div className="lists-item-main flex min-w-0 flex-1 flex-col gap-0.5 self-center">
        <span
          className={`min-w-0 whitespace-pre-wrap break-words text-sm ${
            done ? "text-muted line-through" : ""
          }`}
        >
          {item.label || UNTITLED_LIST_LABEL}
        </span>
      </div>
    </div>
  );
}
