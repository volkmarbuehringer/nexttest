"use client";

import { useActionState } from "react";
import { loginAction } from "@/app/actions";
import { FormError } from "@/components/form/form-error";
import { FormField } from "@/components/form/form-field";
import { FORM_CONTROL_CLASS } from "@/components/form/form-styles";
import { SubmitButton } from "@/components/form/submit-button";
import { INITIAL_LOGIN_STATE } from "@/lib/action-state";

export function LoginForm() {
  const [state, formAction, pending] = useActionState(loginAction, INITIAL_LOGIN_STATE);

  return (
    <form
      action={formAction}
      className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5 shadow-sm sm:p-6"
    >
      <FormField label="Email" htmlFor="login-email">
        <input
          id="login-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          defaultValue={state.email}
          placeholder="you@example.com"
          aria-invalid={state.error ? true : undefined}
          aria-describedby={state.error ? "login-error" : undefined}
          className={FORM_CONTROL_CLASS}
        />
      </FormField>

      <FormField label="Password" htmlFor="login-password">
        <input
          id="login-password"
          name="password"
          type="password"
          required
          autoComplete="current-password"
          aria-invalid={state.error ? true : undefined}
          aria-describedby={state.error ? "login-error" : undefined}
          className={FORM_CONTROL_CLASS}
        />
      </FormField>

      <FormError id="login-error" variant="inline" message={state.error} />

      <SubmitButton pending={pending} pendingLabel="Signing in…">
        Sign in
      </SubmitButton>
    </form>
  );
}
