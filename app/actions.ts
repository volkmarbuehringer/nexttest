"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  GENERIC_ACTION_ERROR,
  type ActionResult,
  type CreateTodoState,
  type LoginState,
} from "@/lib/action-state";
import { authenticateUser, endSession, requireUser, startSession } from "@/lib/auth";
import {
  checkLoginAttemptAllowed,
  clearLoginFailures,
  recordLoginFailure,
} from "@/lib/login-rate-limit";
import { clearCompleted, createTodo, deleteTodo, updateTodo } from "@/lib/todos";
import { normalizeEmail, parseTodoId, ValidationError } from "@/lib/validation";

const INVALID_ID_ERROR = "Invalid todo id.";
const NOT_FOUND_ERROR = "Todo not found. It may have been deleted.";

function toErrorMessage(error: unknown): string {
  if (error instanceof ValidationError) {
    return error.message;
  }
  console.error("Todo action failed:", error);
  return GENERIC_ACTION_ERROR;
}

function revalidateTodoViews(): void {
  revalidatePath("/");
  revalidatePath("/admin");
}

export async function loginAction(
  _previousState: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const rawEmail = formData.get("email");
  const rawPassword = formData.get("password");
  const email = typeof rawEmail === "string" ? rawEmail : "";
  const password = typeof rawPassword === "string" ? rawPassword : "";

  if (email.trim() === "" || password === "") {
    return { error: "Email and password are required.", email };
  }

  const headerStore = await headers();
  const forwardedFor = headerStore.get("x-forwarded-for") ?? "";
  const ip =
    forwardedFor.split(",")[0]?.trim() || headerStore.get("x-real-ip")?.trim() || "local";
  const emailKey = `email:${normalizeEmail(email) ?? email.trim().toLowerCase()}`;
  const ipKey = `ip:${ip}`;
  if (!checkLoginAttemptAllowed(emailKey).allowed || !checkLoginAttemptAllowed(ipKey).allowed) {
    return { error: "Too many login attempts. Please try again later.", email };
  }

  try {
    const user = await authenticateUser(email, password);
    if (!user) {
      recordLoginFailure(emailKey);
      recordLoginFailure(ipKey);
      return { error: "Invalid email or password.", email };
    }
    clearLoginFailures(emailKey);
    clearLoginFailures(ipKey);
    await startSession(user.id);
  } catch (error) {
    console.error("Login failed:", error);
    return { error: GENERIC_ACTION_ERROR, email };
  }

  revalidatePath("/", "layout");
  return redirect("/");
}

export async function logoutAction(): Promise<void> {
  try {
    await endSession();
  } catch (error) {
    console.error("Logout failed:", error);
  }
  revalidatePath("/", "layout");
  redirect("/login");
}

export async function createTodoAction(
  _previousState: CreateTodoState,
  formData: FormData,
): Promise<CreateTodoState> {
  const user = await requireUser();
  const rawTitle = formData.get("title");
  const submittedTitle = typeof rawTitle === "string" ? rawTitle : "";

  try {
    await createTodo(user.id, submittedTitle);
    revalidateTodoViews();
    return { error: null, title: "" };
  } catch (error) {
    return { error: toErrorMessage(error), title: submittedTitle };
  }
}

export async function toggleTodoAction(id: number, completed: boolean): Promise<ActionResult> {
  const user = await requireUser();
  const todoId = parseTodoId(id);
  if (todoId === null) {
    return { ok: false, error: INVALID_ID_ERROR };
  }

  try {
    const updated = await updateTodo(user.id, todoId, { completed });
    revalidateTodoViews();
    return updated ? { ok: true } : { ok: false, error: NOT_FOUND_ERROR };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}

export async function renameTodoAction(id: number, title: string): Promise<ActionResult> {
  const user = await requireUser();
  const todoId = parseTodoId(id);
  if (todoId === null) {
    return { ok: false, error: INVALID_ID_ERROR };
  }

  try {
    const updated = await updateTodo(user.id, todoId, { title });
    revalidateTodoViews();
    return updated ? { ok: true } : { ok: false, error: NOT_FOUND_ERROR };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}

export async function deleteTodoAction(id: number): Promise<ActionResult> {
  const user = await requireUser();
  const todoId = parseTodoId(id);
  if (todoId === null) {
    return { ok: false, error: INVALID_ID_ERROR };
  }

  try {
    const deleted = await deleteTodo(user.id, todoId);
    revalidateTodoViews();
    return deleted ? { ok: true } : { ok: false, error: NOT_FOUND_ERROR };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}

export async function clearCompletedAction(): Promise<ActionResult> {
  const user = await requireUser();
  try {
    await clearCompleted(user.id);
    revalidateTodoViews();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}
