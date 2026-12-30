import { expect, test } from "@playwright/test";
import {
  addListItem,
  createList,
  gotoLists,
  listItemRow,
  listsRoot,
  loginAs,
  selectSidebarList,
  sidebarRow,
  sidebarRowById,
  uniqueName,
  waitForListApiResponse,
  waitForSavedListPatch,
} from "./helpers";

test.describe("lists workspace smoke", () => {
  test("creates a list, autosaves across reload, and undoes an item delete", async ({
    page,
  }) => {
    await loginAs(page, "user");
    await gotoLists(page);

    const listTitle = uniqueName("E2E Liste");
    const listId = await createList(page, listTitle);

    const itemLabel = uniqueName("Milch kaufen");
    const itemId = await addListItem(page, itemLabel);

    const doneCheckbox = listItemRow(page, itemLabel).locator(
      `[data-done-item="${itemId}"]`,
    );
    await waitForSavedListPatch(page, () => doneCheckbox.check());
    await expect(doneCheckbox).toBeChecked();

    // Reload proves the title, item and done state were persisted by autosave.
    await page.reload();
    await expect(page.locator('[data-lists-hydrated="true"]')).toBeVisible();
    await expect(page.locator("#lists-title")).toHaveValue(listTitle);
    await expect(listsRoot(page)).toHaveAttribute("data-lists-active-id", String(listId));
    const reloadedRow = listItemRow(page, itemLabel);
    await expect(reloadedRow).toBeVisible();
    await expect(reloadedRow.locator(`[data-done-item="${itemId}"]`)).toBeChecked();

    // Delete via the row kebab menu, then restore with the undo action.
    await reloadedRow.locator("[data-item-menu-button]").click();
    await waitForSavedListPatch(page, async () => {
      await reloadedRow.locator('[data-item-actions] [data-row-action="delete"]').click();
    });
    await expect(listItemRow(page, itemLabel)).toHaveCount(0);

    const undoButton = listsRoot(page).getByRole("button", { name: /Rückgängig/ });
    await expect(undoButton).toBeVisible();
    await waitForSavedListPatch(page, () => undoButton.click());
    await expect(listItemRow(page, itemLabel)).toBeVisible();
  });

  test("detects a concurrent edit and reloads the server version", async ({
    page,
    context,
  }) => {
    await loginAs(page, "user");
    await gotoLists(page);

    const listTitle = uniqueName("Konflikt Liste");
    await createList(page, listTitle);

    const secondPage = await context.newPage();
    try {
      await secondPage.goto(page.url());
      await expect(secondPage.locator('[data-lists-hydrated="true"]')).toBeVisible();
      await expect(secondPage.locator("#lists-title")).toHaveValue(listTitle);

      const serverTitle = uniqueName("Server Titel");
      await waitForSavedListPatch(page, () => page.locator("#lists-title").fill(serverTitle));
      await expect(page.locator("#lists-title")).toHaveValue(serverTitle);

      const localTitle = uniqueName("Lokaler Titel");
      await waitForListApiResponse(
        secondPage,
        { method: "PATCH", pathname: /^\/api\/lists\/\d+$/, status: 409 },
        () => secondPage.locator("#lists-title").fill(localTitle),
      );

      const conflictAlert = secondPage
        .getByRole("alert")
        .filter({ hasText: "Die Liste wurde in einem anderen Tab geändert." });
      await expect(conflictAlert).toBeVisible();
      await expect(
        conflictAlert.getByRole("button", { name: "Verwerfen & neu laden" }),
      ).toBeVisible();
      await expect(
        conflictAlert.getByRole("button", { name: "Trotzdem speichern" }),
      ).toBeVisible();

      await conflictAlert.getByRole("button", { name: "Verwerfen & neu laden" }).click();
      await expect(secondPage.locator("#lists-title")).toHaveValue(serverTitle);
      await expect(conflictAlert).toHaveCount(0);
      await expect(secondPage.locator("[data-save-status]")).toHaveText("Gespeichert");

      await secondPage.reload();
      await expect(secondPage.locator('[data-lists-hydrated="true"]')).toBeVisible();
      await expect(secondPage.locator("#lists-title")).toHaveValue(serverTitle);
    } finally {
      await secondPage.close();
    }
  });

  test("moves an item between lists and restores a deleted list", async ({ page }) => {
    await loginAs(page, "user");
    await gotoLists(page);

    const sourceTitle = uniqueName("Quelle");
    const targetTitle = uniqueName("Ziel");
    const itemLabel = uniqueName("Wanderndes Element");

    const sourceId = await createList(page, sourceTitle);
    await addListItem(page, itemLabel);
    const targetId = await createList(page, targetTitle);
    await expect(sidebarRow(page, sourceTitle)).toBeVisible();
    await expect(sidebarRow(page, targetTitle)).toBeVisible();

    await selectSidebarList(page, sourceTitle);
    const sourceRow = listItemRow(page, itemLabel);
    await sourceRow.locator("[data-item-menu-button]").click();

    const picker = page.locator("[data-target-picker-overlay]");
    await page.locator('[data-item-actions] [data-row-action="move"]').click();
    await expect(picker).toBeVisible();
    await picker.locator("[data-target-picker-search]").fill(targetTitle);
    const option = picker.locator("[data-target-option]").filter({ hasText: targetTitle });
    await expect(option).toBeVisible();
    await waitForListApiResponse(
      page,
      { method: "POST", pathname: new RegExp(`^/api/lists/${sourceId}/move$`) },
      () => option.click(),
    );

    await expect(listItemRow(page, itemLabel)).toHaveCount(0);
    await expect(page.locator("[data-transfer-notice]")).toContainText("verschoben");

    await selectSidebarList(page, targetTitle);
    await expect(listItemRow(page, itemLabel)).toBeVisible();

    // Delete the active list, then restore it from the sidebar undo notice.
    const targetRow = sidebarRowById(page, targetId);
    await targetRow.locator("[data-list-menu-button]").click();
    await waitForListApiResponse(
      page,
      { method: "DELETE", pathname: `/api/lists/${targetId}` },
      () => targetRow.locator("[data-list-delete-btn]").click(),
    );
    await expect(sidebarRowById(page, targetId)).toHaveCount(0);
    const undoNotice = page.locator("[data-undo-notice]");
    await expect(undoNotice).toContainText(targetTitle);
    await waitForListApiResponse(
      page,
      { method: "POST", pathname: `/api/lists/${targetId}/restore` },
      () => undoNotice.locator("[data-undo-action]").click(),
    );
    await expect(sidebarRowById(page, targetId)).toBeVisible();

    await selectSidebarList(page, targetTitle);
    await expect(listItemRow(page, itemLabel)).toBeVisible();
  });

  test("reorders items with keyboard grab mode and drag-and-drop", async ({ page }) => {
    await loginAs(page, "user");
    await gotoLists(page);
    const listTitle = uniqueName("Sortier Liste");
    await createList(page, listTitle);
    await addListItem(page, "Eins");
    await addListItem(page, "Zwei");
    await addListItem(page, "Drei");

    const rows = listsRoot(page).locator('[role="listitem"]');
    await expect(rows).toHaveCount(3);

    // Keyboard: focus the first row, grab with Enter, move down with ArrowDown,
    // drop with Enter.
    const firstRow = listItemRow(page, "Eins");
    await firstRow.focus();
    await firstRow.press("Enter");
    await expect(page.locator("[data-grabbed]")).toHaveCount(1);
    await waitForSavedListPatch(page, () => firstRow.press("ArrowDown"));
    await expect(page.locator("[data-grabbed]")).toHaveCount(1);
    await firstRow.press("Enter");
    await expect(page.locator("[data-grabbed]")).toHaveCount(0);

    await expect(rows.nth(0)).toContainText("Zwei");
    await expect(rows.nth(1)).toContainText("Eins");
    await expect(rows.nth(2)).toContainText("Drei");

    // Drag "Drei" onto the top half of "Zwei" so it becomes first.
    const dragRow = listItemRow(page, "Drei");
    const dropTarget = listItemRow(page, "Zwei");
    await waitForSavedListPatch(page, () =>
      dragRow.dragTo(dropTarget, { targetPosition: { x: 20, y: 4 } }),
    );
    await expect(rows.nth(0)).toContainText("Drei");
    await expect(rows.nth(1)).toContainText("Zwei");
    await expect(rows.nth(2)).toContainText("Eins");

    await page.reload();
    await expect(page.locator('[data-lists-hydrated="true"]')).toBeVisible();
    await expect(page.locator("#lists-title")).toHaveValue(listTitle);
    const reloadedRows = listsRoot(page).locator('[role="listitem"]');
    await expect(reloadedRows.nth(0)).toContainText("Drei");
    await expect(reloadedRows.nth(1)).toContainText("Zwei");
    await expect(reloadedRows.nth(2)).toContainText("Eins");
  });
});
