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
    <main className="flex min-h-screen w-full items-center justify-center bg-transparent px-4 text-[#F8FAFC]">
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="flex flex-col items-center gap-4 rounded-2xl border border-[rgba(120,170,255,0.2)] bg-[rgba(18,39,75,0.8)] px-8 py-7 text-center shadow-[0_18px_40px_-14px_rgba(2,6,23,0.65)] backdrop-blur-md"
      >
        {spinner}
        <span className="text-sm font-medium text-[#A9BAD3] sm:text-base">
          {message}
        </span>
      </div>
    </main>
  );
}
