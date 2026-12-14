"use client";

import { useSyncExternalStore } from "react";
import { formatDateTimeInLocalTimezone } from "@/lib/utils/date-time";

const subscribe = () => () => {};

export function LocalDepartureTime({ value }: { value: string }) {
  const formatted = useSyncExternalStore(
    subscribe,
    () => formatDateTimeInLocalTimezone(value),
    () => "—"
  );

  return <time dateTime={value}>{formatted}</time>;
}
