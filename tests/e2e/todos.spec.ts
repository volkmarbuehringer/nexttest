import { expect, test } from "@playwright/test";
import { loginAs, uniqueName } from "./helpers";

test.describe("todos smoke", () => {
  test("adds, completes, and deletes a todo", async ({ page }) => {
    await loginAs(page, "user");
    const title = uniqueName("E2E todo");

    const input = page.locator("#new-todo-title");
    await input.fill(title);
    await page.getByRole("button", { name: "Add todo" }).click();
    await expect(page.getByText(title, { exact: true })).toBeVisible();

    const checkbox = page.getByRole("checkbox", {
      name: `Mark "${title}" as completed`,
    });
    await checkbox.click();
    await expect(
      page.getByRole("checkbox", { name: `Mark "${title}" as active` }),
    ).toBeChecked();

    await page.getByRole("button", { name: `Delete "${title}"` }).click();
    await expect(page.getByText(title, { exact: true })).toHaveCount(0);
  });
});
