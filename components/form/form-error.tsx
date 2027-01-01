const FORM_ERROR_INLINE_CLASS = "text-sm font-medium text-danger";

const FORM_ERROR_BANNER_CLASS =
  "rounded-xl border border-border bg-danger-surface px-3 py-2 text-sm font-medium text-danger";

interface FormErrorProps {
  message: string | null | undefined;
  id?: string | undefined;
  variant?: "banner" | "inline";
}

export function FormError({ message, id, variant = "banner" }: FormErrorProps) {
  if (!message) {
    return null;
  }
  return (
    <p
      id={id}
      role="alert"
      className={variant === "inline" ? FORM_ERROR_INLINE_CLASS : FORM_ERROR_BANNER_CLASS}
    >
      {message}
    </p>
  );
}
