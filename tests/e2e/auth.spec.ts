import { expect, test } from "@playwright/test";
import { loginAs, logout, seededCredentials } from "./helpers";

test.describe("auth and role gates", () => {
  test("unauthenticated page requests redirect to /login and the API returns 401", async ({
    request,
  }) => {
    for (const path of ["/", "/admin", "/admin/upload", "/clients", "/clients-service", "/lists"]) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), `GET ${path}`).toBe(307);
      const location = response.headers()["location"];
      expect(location, `Location for ${path}`).toBeTruthy();
      expect(new URL(location ?? "", "http://127.0.0.1").pathname).toBe("/login");
    }

    const todosResponse = await request.get("/api/todos");
    expect(todosResponse.status()).toBe(401);
    expect(await todosResponse.json()).toEqual({ error: "Authentication required." });

    const listsResponse = await request.get("/api/lists");
    expect(listsResponse.status()).toBe(401);
    expect(await listsResponse.json()).toEqual({ error: "Authentication required." });
  });

  test("a regular user can log in, use lists, and is blocked from admin routes", async ({
    page,
  }) => {
    await loginAs(page, "user");

    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Lists", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Admin", exact: true })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Uploads", exact: true })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Clients", exact: true })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Clients (Service)", exact: true })).toHaveCount(
      0,
    );

    await page.goto("/admin");
    await expect(page).toHaveURL((url) => url.pathname === "/");
    await expect(page.getByRole("heading", { level: 1, name: "Todos" })).toBeVisible();

    await page.goto("/admin/upload");
    await expect(page).toHaveURL((url) => url.pathname === "/");

    await page.goto("/clients");
    await expect(page).toHaveURL((url) => url.pathname === "/");

    await page.goto("/lists");
    await expect(page.locator('[data-lists-hydrated="true"]')).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Lists" })).toBeVisible();

    await logout(page);
    await page.goto("/");
    await expect(page).toHaveURL((url) => url.pathname === "/login");
  });

  test("an admin can open the admin overview and client directory", async ({ page }) => {
    const admin = seededCredentials("admin");
    const user = seededCredentials("user");
    await loginAs(page, "admin");

    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Admin", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Uploads", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Clients", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Clients (Service)", exact: true })).toBeVisible();

    await nav.getByRole("link", { name: "Admin", exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/admin");
    await expect(page.getByRole("heading", { level: 1, name: "Accounts" })).toBeVisible();
    await expect(page.getByText(admin.email).first()).toBeVisible();
    await expect(page.getByText(user.email).first()).toBeVisible();

    await nav.getByRole("link", { name: "Clients", exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/clients");
    await expect(page.getByRole("heading", { level: 1, name: "Clients" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Client directory" })).toBeVisible();
  });
});
