import { expect, type Locator, type Page } from "@playwright/test";

type SeededRole = "user" | "admin";

interface SeedCredentials {
  email: string;
  password: string;
}

interface ListResponseWait {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  pathname: string | RegExp;
  status?: number;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} must be set for Playwright smoke tests.`);
  }
  return value;
}

export function seededCredentials(role: SeededRole): SeedCredentials {
  return role === "user"
    ? { email: requireEnv("SEED_USER_EMAIL"), password: requireEnv("SEED_USER_PASSWORD") }
    : { email: requireEnv("SEED_ADMIN_EMAIL"), password: requireEnv("SEED_ADMIN_PASSWORD") };
}

export async function loginAs(page: Page, role: SeededRole): Promise<void> {
  const credentials = seededCredentials(role);
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(credentials.email);
  await page.getByLabel("Password", { exact: true }).fill(credentials.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.getByRole("heading", { level: 1, name: "Todos" })).toBeVisible();
}

export async function logout(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Log out" }).click();
  await page.waitForURL((url) => url.pathname === "/login");
  await expect(page.getByRole("heading", { level: 1, name: "Log in" })).toBeVisible();
}

export function uniqueName(prefix: string): string {
  return `${prefix} ${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
}

function matchesPath(pathname: string, expected: string | RegExp): boolean {
  return typeof expected === "string" ? pathname === expected : expected.test(pathname);
}

export async function waitForListApiResponse(
  page: Page,
  wait: ListResponseWait,
  action: () => Promise<void>,
): Promise<void> {
  const responsePromise = page.waitForResponse((response) => {
    if (response.request().method() !== wait.method) return false;
    const { pathname } = new URL(response.url());
    if (!matchesPath(pathname, wait.pathname)) return false;
    return wait.status === undefined ? response.ok() : response.status() === wait.status;
  });
  await action();
  await responsePromise;
}

export async function waitForSavedListPatch(
  page: Page,
  action: () => Promise<void>,
): Promise<void> {
  await waitForListApiResponse(
    page,
    { method: "PATCH", pathname: /^\/api\/lists\/\d+$/ },
    action,
  );
  await expect(page.locator("[data-save-status]")).toHaveText("Gespeichert");
}

export function listsRoot(page: Page): Locator {
  return page.locator("[data-lists-ready]");
}

export function sidebarRow(page: Page, title: string): Locator {
  return page.locator("[data-lists-sidebar] [data-list-id]").filter({ hasText: title });
}

export function sidebarRowById(page: Page, id: number): Locator {
  return page.locator(`[data-lists-sidebar] [data-list-id="${id}"]`);
}

export function listItemRow(page: Page, label: string): Locator {
  return listsRoot(page).locator('[role="listitem"]').filter({ hasText: label });
}

export async function gotoLists(page: Page): Promise<void> {
  await page.goto("/lists");
  await expect(page.locator('[data-lists-hydrated="true"]')).toBeVisible();
  await expect(listsRoot(page)).toBeVisible();
}

export async function createList(page: Page, title: string): Promise<number> {
  await page.locator("[data-lists-new-link]").click();
  const titleInput = page.locator("#lists-title");
  await expect(titleInput).toHaveValue("");
  await titleInput.fill(title);
  await waitForListApiResponse(page, { method: "POST", pathname: "/api/lists" }, async () => {
    await page.getByRole("button", { name: "+ Liste hinzufügen" }).click();
  });
  await expect(page.locator("[data-save-status]")).toHaveText("Gespeichert");
  const activeId = Number(await listsRoot(page).getAttribute("data-lists-active-id"));
  if (!Number.isSafeInteger(activeId) || activeId < 1) {
    throw new Error(`Created list did not expose a valid active id (got ${activeId}).`);
  }
  await expect(sidebarRow(page, title)).toBeVisible();
  return activeId;
}

export async function selectSidebarList(page: Page, title: string): Promise<number> {
  const row = sidebarRow(page, title);
  const id = Number(await row.getAttribute("data-list-id"));
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new Error(`Sidebar row for "${title}" has no valid list id.`);
  }
  const root = listsRoot(page);
  if ((await root.getAttribute("data-lists-active-id")) !== String(id)) {
    const responsePromise = page.waitForResponse((response) => {
      const { pathname } = new URL(response.url());
      return (
        response.request().method() === "GET" &&
        pathname === `/api/lists/${id}` &&
        response.ok()
      );
    });
    await row.locator("a.lists-sidebar-link").click();
    await responsePromise;
  }
  await expect(root).toHaveAttribute("data-lists-active-id", String(id));
  await expect(page.locator("#lists-title")).toHaveValue(title);
  return id;
}

export async function addListItem(page: Page, label: string): Promise<string> {
  const input = page.getByLabel("Neues Element", { exact: true });
  await input.fill(label);
  await waitForSavedListPatch(page, () => input.press("Enter"));
  const row = listItemRow(page, label);
  await expect(row).toBeVisible();
  const id = await row.getAttribute("data-item-id");
  if (!id) {
    throw new Error(`List item "${label}" has no data-item-id.`);
  }
  return id;
}
