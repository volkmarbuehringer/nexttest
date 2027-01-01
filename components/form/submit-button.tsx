import type { ComponentProps, ReactNode } from "react";
import { PRIMARY_BUTTON_CLASS } from "@/components/form/form-styles";

interface SubmitButtonProps
  extends Omit<ComponentProps<"button">, "type" | "disabled" | "children"> {
  pending?: boolean;
  pendingLabel?: string | undefined;
  disabled?: boolean | undefined;
  children: ReactNode;
}

export function SubmitButton({
  pending = false,
  pendingLabel,
  disabled,
  className = PRIMARY_BUTTON_CLASS,
  children,
  ...buttonProps
}: SubmitButtonProps) {
  return (
    <button
      {...buttonProps}
      type="submit"
      disabled={disabled === true || pending}
      className={className}
    >
      {pending && pendingLabel ? pendingLabel : children}
    </button>
  );
}
