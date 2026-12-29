import { ListsWorkspace } from "@/components/lists/lists-workspace";
import { requireUser } from "@/lib/auth";
import { loadListsPageData } from "@/lib/lists-page";
import type { ListsSearchParams } from "@/lib/lists-url";

export async function ListsPageContent({
  searchParams,
}: {
  searchParams: Promise<ListsSearchParams>;
}) {
  const user = await requireUser();
  const params = await searchParams;
  const initial = await loadListsPageData(user, params);
  return <ListsWorkspace initial={initial} />;
}
