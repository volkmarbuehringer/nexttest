"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { scopeUserIdFor } from "@/lib/list-http";
import { parsePositiveListId } from "@/lib/list-params";
import { softDeleteList, restoreList } from "@/lib/lists";
import {
  applyListDeletionToUrlState,
  applyListRestoreToUrlState,
  buildListsHref,
  EMPTY_LISTS_URL_STATE,
  parseListsReturnTo,
  type ListsUrlState,
} from "@/lib/lists-url";

const FALLBACK_STATE: ListsUrlState = { ...EMPTY_LISTS_URL_STATE };
const FALLBACK_DELETE_STATE: ListsUrlState = { ...EMPTY_LISTS_URL_STATE, isNew: false };

function parseReturnState(raw: unknown): ListsUrlState | null {
  return parseListsReturnTo(raw);
}

/** No-JS fallback for the sidebar delete form; JS uses DELETE /api/lists/:id. */
export async function deleteListAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const id = parsePositiveListId(formData.get("id"));
  const baseState = parseReturnState(formData.get("returnTo"));
  if (id === null) {
    redirect(buildListsHref(baseState ?? FALLBACK_STATE));
  }

  let deleted: Awaited<ReturnType<typeof softDeleteList>> = null;
  try {
    deleted = await softDeleteList(id, scopeUserIdFor(user));
  } catch (error) {
    console.error("Delete list action failed:", error);
  }
  revalidatePath("/lists");
  if (!deleted) {
    redirect(buildListsHref(baseState ?? FALLBACK_STATE));
  }
  const nextState = applyListDeletionToUrlState(baseState ?? FALLBACK_DELETE_STATE, id);
  redirect(buildListsHref(nextState));
}

/** No-JS fallback for the sidebar undo notice's restore form. */
export async function restoreListAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const id = parsePositiveListId(formData.get("id"));
  const baseState = parseReturnState(formData.get("returnTo")) ?? FALLBACK_STATE;
  if (id !== null) {
    try {
      await restoreList(id, scopeUserIdFor(user));
    } catch (error) {
      console.error("Restore list action failed:", error);
    }
    revalidatePath("/lists");
  }
  redirect(buildListsHref(applyListRestoreToUrlState(baseState)));
}
