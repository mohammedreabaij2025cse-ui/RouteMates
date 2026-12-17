type LoadingIndicatorProps = {
  message: string;
  variant?: "screen" | "inline";
};

export function LoadingIndicator({
  message,
  variant = "screen",
}: LoadingIndicatorProps) {
  const spinnerClassName =
    variant === "inline"
      ? "h-4 w-4 border-current/30 border-t-current"
      : "h-7 w-7 border-[#E5EAF2] border-t-[#2563EB]";
  const spinner = (
    <span
      aria-hidden="true"
      className={`${spinnerClassName} animate-spin rounded-full border-2 motion-reduce:animate-none`}
    />
  );

  if (variant === "inline") {
    return (
      <span
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="inline-flex items-center justify-center gap-2"
      >
        {spinner}
        <span>{message}</span>
      </span>
    );
  }

  return (
    <main className="flex min-h-screen w-full items-center justify-center bg-transparent px-4 text-[#172033]">
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="flex flex-col items-center gap-4 rounded-2xl border border-[#E5EAF2] bg-white px-8 py-7 text-center shadow-xs"
      >
        {spinner}
        <span className="text-sm font-medium text-[#64748B] sm:text-base">
          {message}
        </span>
      </div>
    </main>
  );
}
