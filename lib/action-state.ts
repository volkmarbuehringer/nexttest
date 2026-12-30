import type { ClientFieldErrors } from "@/lib/client-validation";

export const GENERIC_ACTION_ERROR = "Something went wrong. Please try again.";

export interface CreateTodoState {
  error: string | null;
  title: string;
}

export const INITIAL_CREATE_STATE: CreateTodoState = {
  error: null,
  title: "",
};

export type ClientFormMode = "create" | "edit";

export interface ClientFormState {
  values: Record<string, string>;
  fieldErrors: ClientFieldErrors;
  formError: string | null;
}

export interface LoginState {
  error: string | null;
  email: string;
}

export const INITIAL_LOGIN_STATE: LoginState = {
  error: null,
  email: "",
};

export type ActionResult = { ok: true } | { ok: false; error: string };
