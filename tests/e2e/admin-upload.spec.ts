import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers";

test.describe("admin uploads smoke", () => {
  test("uploads, downloads, and deletes a file", async ({ page }) => {
    await loginAs(page, "admin");

    const nav = page.getByRole("navigation", { name: "Main" });
    await nav.getByRole("link", { name: "Uploads", exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/admin/upload");
    await expect(page.getByRole("heading", { level: 1, name: "Uploads" })).toBeVisible();

    const filename = `upload-${Date.now()}-${Math.floor(Math.random() * 10_000)}.txt`;
    const content = "Hello upload";
    await page.locator("#upload-files").setInputFiles({
      name: filename,
      mimeType: "text/plain",
      buffer: Buffer.from(content),
    });
    await page.getByRole("button", { name: "Upload" }).click();
    await expect(page).toHaveURL(
      (url) => url.pathname === "/admin/upload" && url.searchParams.get("uploaded") === "1",
    );
    await expect(page.getByRole("status").filter({ hasText: "File uploaded." })).toBeVisible();

    const row = page.locator(`[data-upload-filename="${filename}"]`);
    await expect(row).toBeVisible();
    await expect(row).toContainText("Text");
    await expect(row).toContainText("12 B");

    const downloadPromise = page.waitForEvent("download");
    await row.getByRole("link", { name: `Download ${filename}`, exact: true }).first().click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(filename);

    page.once("dialog", (dialog) => dialog.accept());
    await row.getByRole("button", { name: `Delete ${filename}`, exact: true }).click();
    await expect(page).toHaveURL(
      (url) => url.pathname === "/admin/upload" && url.searchParams.get("deleted") === "1",
    );
    await expect(page.getByRole("status").filter({ hasText: "File deleted." })).toBeVisible();
    await expect(page.locator(`[data-upload-filename="${filename}"]`)).toHaveCount(0);
  });

  test("searches, sorts, filters by kind tabs, and paginates", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/admin/upload");
    await expect(page.getByRole("heading", { level: 1, name: "Uploads" })).toBeVisible();

    const prefix = `grid-${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
    const files = Array.from({ length: 16 }, (_, index) => {
      const number = String(index + 1).padStart(2, "0");
      const isPdf = index < 8;
      return {
        name: `${prefix}-${number}.${isPdf ? "pdf" : "txt"}`,
        mimeType: isPdf ? "application/pdf" : "text/plain",
        buffer: Buffer.from(`file ${number}`),
      };
    });
    await page.locator("#upload-files").setInputFiles(files);
    await page.getByRole("button", { name: "Upload" }).click();
    await expect(page).toHaveURL(
      (url) => url.pathname === "/admin/upload" && url.searchParams.get("uploaded") === "16",
    );

    await page.locator("#uploads-filter").fill(prefix);
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get("filter") === prefix && url.searchParams.get("page") === "1",
    );
    await expect(page.getByText("16 files", { exact: true })).toBeVisible();
    await expect(page.getByText("Page 1 of 2", { exact: true })).toBeVisible();
    await expect(page.locator('[data-uploads-table="true"] tbody tr')).toHaveCount(15);

    const kindTabs = page.getByRole("group", { name: "Filter by file type" });
    await expect(kindTabs.getByRole("link", { name: "All: 16 files" })).toBeVisible();
    await expect(kindTabs.getByRole("link", { name: "PDF: 8 files" })).toBeVisible();
    await expect(kindTabs.getByRole("link", { name: "Text: 8 files" })).toBeVisible();
    await expect(kindTabs.getByRole("link", { name: "Images: 0 files" })).toBeVisible();

    await page.getByRole("link", { name: "File", exact: true }).click();
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get("sort") === "filename" &&
        url.searchParams.get("order") === "asc" &&
        url.searchParams.get("page") === "1",
    );
    await expect(page.locator('[data-uploads-table="true"] tbody tr').first()).toContainText(
      `${prefix}-01.pdf`,
    );

    await page.getByRole("link", { name: "Next", exact: true }).click();
    await expect(page).toHaveURL((url) => url.searchParams.get("page") === "2");
    await expect(page.locator('[data-uploads-table="true"] tbody tr')).toHaveCount(1);
    await expect(page.locator('[data-uploads-table="true"] tbody tr').first()).toContainText(
      `${prefix}-16.txt`,
    );
    await expect(page.getByText("Page 2 of 2", { exact: true })).toBeVisible();

    const row16 = page.locator(`[data-upload-filename="${prefix}-16.txt"]`);
    page.once("dialog", (dialog) => dialog.accept());
    await row16.getByRole("button", { name: `Delete ${prefix}-16.txt`, exact: true }).click();
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get("page") === "2" &&
        url.searchParams.get("sort") === "filename" &&
        url.searchParams.get("order") === "asc" &&
        url.searchParams.get("filter") === prefix &&
        url.searchParams.get("deleted") === "1",
    );
    await expect(page.getByRole("status").filter({ hasText: "File deleted." })).toBeVisible();
    await expect(page.getByText("Page 1 of 1", { exact: true })).toBeVisible();
    await expect(page.locator(`[data-upload-filename="${prefix}-16.txt"]`)).toHaveCount(0);

    await kindTabs.getByRole("link", { name: /^PDF:/ }).click();
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get("kind") === "pdf" &&
        url.searchParams.get("page") === "1" &&
        url.searchParams.get("filter") === prefix,
    );
    await expect(page.locator('[data-uploads-table="true"] tbody tr')).toHaveCount(8);
    await expect(kindTabs.getByRole("link", { name: /^PDF:/ })).toHaveAttribute(
      "aria-current",
      "page",
    );

    await page.locator("#uploads-filter").fill(`${prefix}-missing`);
    await page.getByRole("button", { name: "Search" }).click();
    await expect(
      page.getByText("No PDF files match this search.", { exact: true }),
    ).toBeVisible();
  });
});
