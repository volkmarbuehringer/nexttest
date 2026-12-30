import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ClientValidationError } from "@/lib/client-validation";
import {
  createClient,
  getClientById,
  listClients,
  restoreClient,
  setClientStatus,
  softDeleteClient,
  updateClient,
} from "@/lib/clients";
import { getPool } from "@/lib/db";
import { ValidationError } from "@/lib/validation";
import { closeTestPool, resetClientsTable } from "./helpers/database";

async function seedClient(
  overrides: Partial<{
    name: string;
    email: string;
    role: string;
    status: string;
    registered: number;
  }> = {},
) {
  const index = Math.floor(Math.random() * 1_000_000);
  return createClient({
    name: overrides.name ?? `Client ${String(index).padStart(4, "0")}`,
    email: overrides.email ?? `client-${index}-${Date.now()}@example.com`,
    role: overrides.role ?? "Viewer",
    status: overrides.status ?? "Active",
    registered: overrides.registered ?? Date.UTC(2026, 0, 1) + index * 1000,
  });
}

beforeEach(async () => {
  await resetClientsTable();
});

afterAll(async () => {
  await closeTestPool();
});

describe("createClient", () => {
  it("normalizes the submitted values and applies defaults", async () => {
    const client = await createClient({
      name: "  Ada Lovelace  ",
      email: "  ADA@Example.COM ",
    });

    expect(client.id).toBe(1);
    expect(client.name).toBe("Ada Lovelace");
    expect(client.email).toBe("ada@example.com");
    expect(client.role).toBe("Viewer");
    expect(client.status).toBe("Active");
    expect(client.deletedAt).toBeNull();
    expect(Number.isNaN(new Date(client.registered).getTime())).toBe(false);
    expect(await getClientById(client.id)).toEqual(client);
  });

  it("creates explicit role, status, and registration date", async () => {
    const created = await createClient({
      name: "Grace Hopper",
      email: "grace@example.com",
      role: "Admin",
      status: "Inactive",
      registered: "2026-07-04",
    });

    expect(created).toMatchObject({
      name: "Grace Hopper",
      email: "grace@example.com",
      role: "Admin",
      status: "Inactive",
      registered: Date.UTC(2026, 6, 4),
      deletedAt: null,
    });
  });

  it("rejects invalid values with field-level validation errors", async () => {
    await expect(
      createClient({ name: "Ed", email: "not-an-email", registered: "2025-01-01" }),
    ).rejects.toMatchObject({
      fieldErrors: {
        name: "Name must be at least 8 characters.",
        email: "Enter a valid email address.",
        registered: "Enter a valid date in 2026.",
      },
    });
    await expect(
      createClient({ name: "Valid Name", email: "valid@example.com", role: "Superuser" }),
    ).rejects.toBeInstanceOf(ClientValidationError);
  });

  it("reports a duplicate email as a field error", async () => {
    await createClient({ name: "First Client", email: "dupe@example.com" });
    await expect(
      createClient({ name: "Second Client", email: "DUPE@example.com" }),
    ).rejects.toMatchObject({
      fieldErrors: { email: "A client with this email already exists." },
    });
  });
});

describe("getClientById", () => {
  it("returns a client or null for missing and invalid ids", async () => {
    const client = await seedClient();
    expect(await getClientById(client.id)).toEqual(client);
    expect(await getClientById(client.id + 1000)).toBeNull();
    expect(await getClientById(0)).toBeNull();
    expect(await getClientById("abc")).toBeNull();
  });
});

describe("listClients", () => {
  it("returns an empty page for an empty table", async () => {
    expect(await listClients()).toEqual({ rows: [], total: 0, hasMore: false });
  });

  it("paginates server-side with total count and newest registrations first", async () => {
    const first = await seedClient({ name: "Alpha Client", registered: Date.UTC(2026, 0, 1) });
    const second = await seedClient({ name: "Bravo Client", registered: Date.UTC(2026, 1, 1) });
    const third = await seedClient({ name: "Charlie Client", registered: Date.UTC(2026, 2, 1) });

    const page1 = await listClients({ pageSize: 2, offset: 0 });
    expect(page1.total).toBe(3);
    expect(page1.hasMore).toBe(true);
    expect(page1.rows.map((row) => row.id)).toEqual([third.id, second.id]);

    const page2 = await listClients({ pageSize: 2, offset: 2 });
    expect(page2.total).toBe(3);
    expect(page2.hasMore).toBe(false);
    expect(page2.rows.map((row) => row.id)).toEqual([first.id]);
  });

  it("sorts by whitelisted columns and directions", async () => {
    const alpha = await seedClient({ name: "Alpha Client" });
    const zulu = await seedClient({ name: "Zulu Client" });

    const byNameAsc = await listClients({ sort: "name", order: "asc" });
    expect(byNameAsc.rows.map((row) => row.id)).toEqual([alpha.id, zulu.id]);

    const byNameDesc = await listClients({ sort: "name", order: "desc" });
    expect(byNameDesc.rows.map((row) => row.id)).toEqual([zulu.id, alpha.id]);

    const fallback = await listClients({ sort: "id; DROP TABLE clients", order: "nope" });
    expect(fallback.total).toBe(2);
  });

  it("searches name and email literally and matches a numeric id too", async () => {
    const ada = await seedClient({ name: "Ada Lovelace", email: "ada@math.example" });
    await seedClient({ name: "Percent % Client", email: "percent@example.com" });
    const numeric = await seedClient({ name: "Numeric Client", email: "numeric@example.com" });

    expect((await listClients({ filter: "lovelace" })).rows.map((row) => row.id)).toEqual([ada.id]);
    expect((await listClients({ filter: "MATH.example" })).rows.map((row) => row.id)).toEqual([
      ada.id,
    ]);
    expect((await listClients({ filter: String(numeric.id) })).rows.map((row) => row.id)).toContain(
      numeric.id,
    );
    expect((await listClients({ filter: "%" })).total).toBe(1);
    expect((await listClients({ filter: "   " })).total).toBe(3);
  });

  it("filters by status and excludes soft-deleted rows", async () => {
    const active = await seedClient({ name: "Active Client", status: "Active" });
    const inactive = await seedClient({ name: "Inactive Client", status: "Inactive" });
    const deleted = await seedClient({ name: "Deleted Client", status: "Active" });

    expect((await listClients({ status: "active" })).rows.map((row) => row.id)).toContain(
      active.id,
    );
    expect((await listClients({ status: "active" })).rows.map((row) => row.id)).not.toContain(
      inactive.id,
    );
    expect((await listClients({ status: "inactive" })).rows.map((row) => row.id)).toEqual([
      inactive.id,
    ]);

    await softDeleteClient(deleted.id);
    expect((await listClients()).total).toBe(2);
    expect((await listClients({ status: "active" })).total).toBe(1);
  });

  it("matches legacy lowercase status values in status filters", async () => {
    await listClients();
    const pool = getPool();
    const legacyActive = await pool.query<{ id: number }>(
      `INSERT INTO clients (name, email, role, status, registered)
       VALUES ('Legacy Active', 'legacy-active@example.com', 'Viewer', 'active', 1000)
       RETURNING id`,
    );
    const legacyInactive = await pool.query<{ id: number }>(
      `INSERT INTO clients (name, email, role, status, registered)
       VALUES ('Legacy Inactive', 'legacy-inactive@example.com', 'Viewer', 'inactive', 2000)
       RETURNING id`,
    );

    expect((await listClients({ status: "active" })).rows.map((row) => row.id)).toEqual([
      legacyActive.rows[0]!.id,
    ]);
    expect((await listClients({ status: "inactive" })).rows.map((row) => row.id)).toEqual([
      legacyInactive.rows[0]!.id,
    ]);
  });

  it("clamps invalid offsets and page sizes defensively", async () => {
    await seedClient();
    const result = await listClients({ offset: -5, pageSize: 0 });
    expect(result.total).toBe(1);
    expect(result.rows).toHaveLength(1);
  });
});

describe("updateClient", () => {
  it("updates required fields and preserves omitted optional fields", async () => {
    const client = await seedClient({
      name: "Original Name",
      email: "original@example.com",
      role: "Admin",
      status: "Inactive",
      registered: Date.UTC(2026, 2, 1),
    });

    const updated = await updateClient(client.id, {
      name: "  Updated Name  ",
      email: "UPDATED@Example.com",
    });

    expect(updated).toMatchObject({
      id: client.id,
      name: "Updated Name",
      email: "updated@example.com",
      role: "Admin",
      status: "Inactive",
      registered: Date.UTC(2026, 2, 1),
    });
  });

  it("updates supplied optional fields", async () => {
    const client = await seedClient();
    const updated = await updateClient(client.id, {
      name: "Edited Client",
      email: "edited@example.com",
      role: "Editor",
      status: "Inactive",
      registered: "2026-09-15",
    });

    expect(updated).toMatchObject({
      role: "Editor",
      status: "Inactive",
      registered: Date.UTC(2026, 8, 15),
    });
  });

  it("returns null for missing or invalid ids", async () => {
    expect(
      await updateClient(9999, { name: "Missing Client", email: "missing@example.com" }),
    ).toBeNull();
    expect(await updateClient(0, { name: "Missing Client", email: "missing@example.com" })).toBeNull();
  });

  it("rejects invalid fields and duplicate emails", async () => {
    const first = await seedClient({ name: "First Client", email: "first@example.com" });
    const second = await seedClient({ name: "Second Client", email: "second@example.com" });

    await expect(
      updateClient(first.id, { name: "Ed", email: first.email }),
    ).rejects.toBeInstanceOf(ClientValidationError);
    await expect(
      updateClient(first.id, { name: "First Client", email: second.email }),
    ).rejects.toMatchObject({
      fieldErrors: { email: "A client with this email already exists." },
    });
  });
});

describe("soft delete and restore", () => {
  it("soft-deletes a client and lists only non-deleted rows", async () => {
    const client = await seedClient();
    const deleted = await softDeleteClient(client.id);

    expect(deleted?.id).toBe(client.id);
    expect(deleted?.deletedAt).not.toBeNull();
    expect(await getClientById(client.id)).toBeNull();
    expect(await getClientById(client.id, { includeDeleted: true })).toEqual(deleted);
    expect((await listClients()).total).toBe(0);
    expect(await softDeleteClient(client.id)).toBeNull();
  });

  it("returns null when soft-deleting a missing or invalid id", async () => {
    expect(await softDeleteClient(9999)).toBeNull();
    expect(await softDeleteClient(0)).toBeNull();
  });

  it("restores a soft-deleted client idempotently", async () => {
    const client = await seedClient();
    await softDeleteClient(client.id);

    expect(await restoreClient(client.id)).toBe("restored");
    const restored = await getClientById(client.id);
    expect(restored?.deletedAt).toBeNull();
    expect(await restoreClient(client.id)).toBe("already-active");
    expect(await restoreClient(9999)).toBe("not-found");
  });
});

describe("setClientStatus", () => {
  it("changes status for an active client and returns null for missing ones", async () => {
    const client = await seedClient({ status: "Active" });

    const updated = await setClientStatus(client.id, "Inactive");
    expect(updated?.status).toBe("Inactive");
    expect((await getClientById(client.id))?.status).toBe("Inactive");
    expect(await setClientStatus(9999, "Active")).toBeNull();
  });

  it("rejects unknown status values", async () => {
    const client = await seedClient();
    await expect(
      setClientStatus(client.id, "Paused" as unknown as "Active"),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});
