import {
  isItemPriority,
  MAX_LIST_NESTING_DEPTH,
  LIST_DESCRIPTION_MAX_LENGTH,
  LIST_ITEM_LABEL_MAX_LENGTH,
  LIST_TITLE_MAX_LENGTH,
  type ListItemInput,
  type ListPatchInput,
  type ListStateInput,
} from "@/lib/list-types";

type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

const MAX_LIST_ITEMS_TOTAL = 1_000;
const MAX_ITEM_IDS = 100;
const MAX_ITEM_ID_LENGTH = 200;
const MAX_ITEM_TAG_COUNT = 50;
const MAX_ITEM_TAG_LENGTH = 100;
const MAX_ITEM_DUE_LENGTH = 64;

interface ParseItemBudget {
  count: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalText(
  body: Record<string, unknown>,
  key: "title" | "description",
  label: string,
  maxLength: number,
): ParseResult<string | undefined> {
  const raw = body[key];
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== "string") {
    return { ok: false, error: `${label} must be a string.` };
  }
  const trimmed = raw.trim();
  if (trimmed.length > maxLength) {
    return { ok: false, error: `${label} must be ${maxLength} characters or fewer.` };
  }
  return { ok: true, value: trimmed };
}

function parseItemAtDepth(
  raw: unknown,
  depth: number,
  budget: ParseItemBudget,
): ParseResult<ListItemInput> {
  if (depth > MAX_LIST_NESTING_DEPTH) {
    return { ok: false, error: "List nesting is too deep." };
  }
  if (!isPlainObject(raw)) {
    return { ok: false, error: "Each item must be an object." };
  }
  budget.count += 1;
  if (budget.count > MAX_LIST_ITEMS_TOTAL) {
    return { ok: false, error: `List cannot have more than ${MAX_LIST_ITEMS_TOTAL} items.` };
  }

  if (raw.id !== undefined && typeof raw.id !== "string") {
    return { ok: false, error: "Item id must be a string." };
  }
  if (typeof raw.id === "string" && raw.id.length > MAX_ITEM_ID_LENGTH) {
    return {
      ok: false,
      error: `Item id must be ${MAX_ITEM_ID_LENGTH} characters or fewer.`,
    };
  }
  if (typeof raw.label !== "string") {
    return { ok: false, error: "Item label must be a string." };
  }
  if (raw.label.length > LIST_ITEM_LABEL_MAX_LENGTH) {
    return {
      ok: false,
      error: `Item label must be ${LIST_ITEM_LABEL_MAX_LENGTH} characters or fewer.`,
    };
  }
  if (raw.kind !== undefined && raw.kind !== "list") {
    return { ok: false, error: 'Item kind must be "list".' };
  }
  if (raw.done !== undefined && typeof raw.done !== "boolean") {
    return { ok: false, error: "Item done must be true or false." };
  }
  if (raw.priority !== undefined && !isItemPriority(raw.priority)) {
    return { ok: false, error: "Item priority is invalid." };
  }
  if (raw.due !== undefined && typeof raw.due !== "string") {
    return { ok: false, error: "Item due must be a string." };
  }
  if (typeof raw.due === "string" && raw.due.length > MAX_ITEM_DUE_LENGTH) {
    return {
      ok: false,
      error: `Item due must be ${MAX_ITEM_DUE_LENGTH} characters or fewer.`,
    };
  }
  if (raw.updatedAt !== undefined) {
    if (
      typeof raw.updatedAt !== "number" ||
      !Number.isFinite(raw.updatedAt)
    ) {
      return { ok: false, error: "Item updatedAt must be a finite number." };
    }
  }
  let tags: string[] | undefined;
  if (raw.tags !== undefined) {
    if (
      !Array.isArray(raw.tags) ||
      !raw.tags.every((tag): tag is string => typeof tag === "string")
    ) {
      return { ok: false, error: "Item tags must be an array of strings." };
    }
    if (raw.tags.length > MAX_ITEM_TAG_COUNT) {
      return {
        ok: false,
        error: `Item cannot have more than ${MAX_ITEM_TAG_COUNT} tags.`,
      };
    }
    if (raw.tags.some((tag) => tag.length > MAX_ITEM_TAG_LENGTH)) {
      return {
        ok: false,
        error: `Item tags must be ${MAX_ITEM_TAG_LENGTH} characters or fewer.`,
      };
    }
    tags = raw.tags;
  }

  let items: ListItemInput[] | undefined;
  if (raw.items !== undefined) {
    if (!Array.isArray(raw.items)) {
      return { ok: false, error: "Item items must be an array." };
    }
    const parsedItems: ListItemInput[] = [];
    for (const child of raw.items) {
      const parsed = parseItemAtDepth(child, depth + 1, budget);
      if (!parsed.ok) {
        return parsed;
      }
      parsedItems.push(parsed.value);
    }
    items = parsedItems;
  }

  const item: ListItemInput = {
    label: raw.label,
    ...(raw.id !== undefined ? { id: raw.id } : {}),
    ...(raw.kind === "list" ? { kind: "list" as const } : {}),
    ...(items !== undefined ? { items } : {}),
    ...(typeof raw.done === "boolean" ? { done: raw.done } : {}),
    ...(isItemPriority(raw.priority) ? { priority: raw.priority } : {}),
    ...(typeof raw.due === "string" ? { due: raw.due } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(typeof raw.updatedAt === "number" ? { updatedAt: raw.updatedAt } : {}),
  };
  return { ok: true, value: item };
}

export function parseListItemsInput(raw: unknown): ParseResult<ListItemInput[]> {
  if (!Array.isArray(raw)) {
    return { ok: false, error: "Items must be an array." };
  }
  const budget: ParseItemBudget = { count: 0 };
  const items: ListItemInput[] = [];
  for (const entry of raw) {
    const parsed = parseItemAtDepth(entry, 0, budget);
    if (!parsed.ok) {
      return parsed;
    }
    items.push(parsed.value);
  }
  return { ok: true, value: items };
}

function readOptionalItems(body: Record<string, unknown>): ParseResult<ListItemInput[] | undefined> {
  if (body.items === undefined) {
    return { ok: true, value: undefined };
  }
  return parseListItemsInput(body.items);
}

interface ListInputFields {
  title: string | undefined;
  description: string | undefined;
  items: ListItemInput[] | undefined;
}

function readListInputFields(body: Record<string, unknown>): ParseResult<ListInputFields> {
  const title = readOptionalText(body, "title", "Title", LIST_TITLE_MAX_LENGTH);
  if (!title.ok) {
    return title;
  }
  const description = readOptionalText(
    body,
    "description",
    "Description",
    LIST_DESCRIPTION_MAX_LENGTH,
  );
  if (!description.ok) {
    return description;
  }
  const items = readOptionalItems(body);
  if (!items.ok) {
    return items;
  }
  return {
    ok: true,
    value: { title: title.value, description: description.value, items: items.value },
  };
}

/** Validate a create payload: a non-empty title or description is required. */
export function parseListCreateInput(body: Record<string, unknown>): ParseResult<ListStateInput> {
  const parsed = readListInputFields(body);
  if (!parsed.ok) {
    return parsed;
  }
  const titleValue = parsed.value.title ?? "";
  const descriptionValue = parsed.value.description ?? "";
  if (!titleValue.trim() && !descriptionValue.trim()) {
    return { ok: false, error: "A title or description is required." };
  }
  return {
    ok: true,
    value: {
      title: titleValue,
      description: descriptionValue,
      items: parsed.value.items ?? [],
    },
  };
}

/** Validate a partial patch payload: at least one known field is required. */
export function parseListPatchInput(body: Record<string, unknown>): ParseResult<ListPatchInput> {
  const parsed = readListInputFields(body);
  if (!parsed.ok) {
    return parsed;
  }
  const { title, description, items } = parsed.value;
  if (title === undefined && description === undefined && items === undefined) {
    return {
      ok: false,
      error: "At least title, description or items is required.",
    };
  }
  return {
    ok: true,
    value: {
      ...(title !== undefined ? { title } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(items !== undefined ? { items } : {}),
    },
  };
}

/** Read the optimistic-concurrency precondition from the header or `_if_match`. */
export function readIfMatchValue(headers: Headers, body: unknown): string | null {
  let value = headers.get("If-Match");
  if (value === null && isPlainObject(body) && Object.hasOwn(body, "_if_match")) {
    const bodyValue = body._if_match;
    value = bodyValue != null ? String(bodyValue) : null;
  }
  return value;
}

/** Parse an If-Match value as a non-negative safe integer; invalid values are undefined. */
export function parseIfMatchValue(raw: string | null): number | undefined {
  if (raw === null) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return undefined;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

export function parseItemIdsField(value: unknown): ParseResult<string[]> {
  if (!Array.isArray(value) || !value.every((id): id is string => typeof id === "string")) {
    return { ok: false, error: "itemIds must be an array of strings." };
  }
  if (value.length === 0) {
    return { ok: false, error: "At least one item is required." };
  }
  if (value.length > MAX_ITEM_IDS) {
    return { ok: false, error: `At most ${MAX_ITEM_IDS} item IDs are allowed.` };
  }
  return { ok: true, value };
}
