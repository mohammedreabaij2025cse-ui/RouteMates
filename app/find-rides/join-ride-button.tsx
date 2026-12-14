"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { MapPin, X } from "lucide-react";
import {
  previewJoinDetourAction,
  requestToJoinRide,
  type JoinDetourPreviewResult,
  type JoinRideState,
} from "@/lib/actions/rides";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import { Alert, StatusBadge, ui } from "@/app/components/ui";
import { classifyFareAffordability } from "@/lib/fare/quote-view";

const initialState: JoinRideState = { status: "idle", message: "" };
const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

function formatKm(meters: number): string {
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatMinutes(seconds: number): string {
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

interface DropoffSuggestion {
  placeId: string;
  mainText: string;
  secondaryText: string;
}

interface SelectedDropoff {
  placeId: string;
  sessionToken: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseSuggestions(value: unknown): DropoffSuggestion[] {
  if (!isRecord(value) || !Array.isArray(value.suggestions)) {
    throw new Error("Invalid drop-off suggestion response.");
  }
  return value.suggestions.filter(
    (suggestion): suggestion is DropoffSuggestion =>
      isRecord(suggestion) &&
      typeof suggestion.placeId === "string" &&
      typeof suggestion.mainText === "string" &&
      typeof suggestion.secondaryText === "string"
  );
}

type JoinRideButtonProps = {
  rideId: string;
  unavailableReason?: "Ride full" | "Joining closed";
};

export function JoinRideButton({
  rideId,
  unavailableReason,
}: JoinRideButtonProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [state, formAction, isPending] = useActionState(
    requestToJoinRide,
    initialState
  );
  const [dropoffQuery, setDropoffQuery] = useState("");
  const [dropoffSuggestions, setDropoffSuggestions] = useState<
    DropoffSuggestion[]
  >([]);
  const [selectedDropoff, setSelectedDropoff] =
    useState<SelectedDropoff | null>(null);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);
  const [suggestionError, setSuggestionError] = useState("");
  const [individualFareInput, setIndividualFareInput] = useState("");
  const [detourPreview, setDetourPreview] =
    useState<JoinDetourPreviewResult | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const sessionTokenRef = useRef<string | null>(null);
  const selectionVersionRef = useRef(0);

  useEffect(() => {
    const input = dropoffQuery.trim();
    if (selectedDropoff || input.length < 3) {
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      const sessionToken =
        sessionTokenRef.current ?? window.crypto.randomUUID();
      sessionTokenRef.current = sessionToken;
      setIsLoadingSuggestions(true);
      setSuggestionError("");

      try {
        const response = await fetch("/api/places/autocomplete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ input, sessionToken }),
          signal: controller.signal,
        });
        const payload: unknown = await response.json();
        if (!response.ok) {
          throw new Error("Destination suggestions are unavailable.");
        }

        const suggestions = parseSuggestions(payload);
        if (!cancelled) {
          setDropoffSuggestions(suggestions);
        }
      } catch {
        if (!cancelled) {
          setDropoffSuggestions([]);
          setSuggestionError(
            "Drop-off suggestions are temporarily unavailable. Please try again."
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoadingSuggestions(false);
        }
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [dropoffQuery, selectedDropoff]);

  return (
    <div className="mt-5 border-t border-[#E5EAF2] pt-4">
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        disabled={Boolean(unavailableReason)}
        className={`${ui.buttonPrimary} w-full sm:w-auto`}
      >
        {unavailableReason ?? "Request to Join"}
      </button>

      {!isOpen && state.status !== "idle" && (
        <Alert
          tone={state.status === "success" ? "success" : "danger"}
          role={state.status === "error" ? "alert" : "status"}
          className="mt-3"
        >
          {state.message}
        </Alert>
      )}

      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#101B35]/50 p-4 backdrop-blur-[2px]">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby={`join-ride-title-${rideId}`}
            className="my-auto max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#E5EAF2] bg-white p-6 text-[#172033] shadow-xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2
                  id={`join-ride-title-${rideId}`}
                  className="text-lg font-bold text-[#101B35]"
                >
                  Request to join ride
                </h2>
                <p className="mt-1 text-sm text-[#64748B]">
                  Select your drop-off to preview the route impact and estimated
                  shared fare before sending your request.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                disabled={isPending || isPreviewing}
                aria-label="Close dialog"
                className="rounded-lg p-1.5 text-[#64748B] transition hover:bg-[#F7F9FC] hover:text-[#101B35] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                <X aria-hidden="true" className="h-5 w-5" />
              </button>
            </div>

            {state.status !== "idle" && (
              <Alert
                tone={state.status === "success" ? "success" : "danger"}
                role={state.status === "error" ? "alert" : "status"}
                className="mt-4"
              >
                {state.message}
              </Alert>
            )}

            <form action={formAction} className="mt-5 space-y-4">
              <input type="hidden" name="rideId" value={rideId} />
              <input
                type="hidden"
                name="dropoffPlaceId"
                value={selectedDropoff?.placeId ?? ""}
              />
              <input
                type="hidden"
                name="placesSessionToken"
                value={selectedDropoff?.sessionToken ?? ""}
              />

              <div>
                <label htmlFor={`dropoff-location-${rideId}`} className={ui.label}>
                  Individual drop-off location
                </label>
                <input
                  id={`dropoff-location-${rideId}`}
                  type="text"
                  required
                  minLength={3}
                  maxLength={200}
                  autoComplete="off"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={dropoffSuggestions.length > 0}
                  aria-controls={`dropoff-suggestions-${rideId}`}
                  aria-invalid={Boolean(suggestionError)}
                  value={dropoffQuery}
                  onChange={(event) => {
                    const nextQuery = event.target.value;
                    selectionVersionRef.current += 1;
                    setDropoffQuery(nextQuery);
                    setSelectedDropoff(null);
                    setDropoffSuggestions([]);
                    setSuggestionError("");
                    setDetourPreview(null);
                    setIsLoadingSuggestions(nextQuery.trim().length >= 3);
                  }}
                  placeholder="e.g. Maduravoyal or Lakshmi Nagar, Porur"
                  className={ui.input}
                />
                {isLoadingSuggestions && (
                  <p role="status" className="mt-2 text-xs text-[#64748B]">
                    Searching drop-off locations...
                  </p>
                )}
                {suggestionError && (
                  <p role="alert" className="mt-2 text-xs text-red-700">
                    {suggestionError}
                  </p>
                )}
                {dropoffSuggestions.length > 0 && (
                  <div className="mt-2 overflow-hidden rounded-xl border border-[#E5EAF2] bg-white shadow-sm">
                    <ul id={`dropoff-suggestions-${rideId}`} role="listbox">
                      {dropoffSuggestions.map((suggestion) => (
                        <li
                          key={suggestion.placeId}
                          className="border-b border-[#E5EAF2] last:border-b-0"
                        >
                          <button
                            type="button"
                            role="option"
                            aria-selected={false}
                            className="flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left transition hover:bg-[#F7F9FC] focus-visible:bg-[#EFF6FF] focus-visible:outline-none"
                            onClick={() => {
                              const sessionToken = sessionTokenRef.current;
                              if (!sessionToken) {
                                setSuggestionError(
                                  "Search again and select a drop-off location."
                                );
                                return;
                              }
                              selectionVersionRef.current += 1;
                              setSelectedDropoff({
                                placeId: suggestion.placeId,
                                sessionToken,
                              });
                              sessionTokenRef.current = null;
                              setDetourPreview(null);
                              setSuggestionError("");
                              setIsLoadingSuggestions(false);
                              setDropoffQuery(
                                [
                                  suggestion.mainText,
                                  suggestion.secondaryText,
                                ]
                                  .filter(Boolean)
                                  .join(", ")
                              );
                              setDropoffSuggestions([]);
                            }}
                          >
                            <MapPin
                              aria-hidden="true"
                              className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB]"
                            />
                            <span className="min-w-0">
                              <span className="block text-sm font-medium text-[#101B35]">
                                {suggestion.mainText}
                              </span>
                              {suggestion.secondaryText && (
                                <span className="mt-0.5 block text-xs text-[#64748B]">
                                  {suggestion.secondaryText}
                                </span>
                              )}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    <p className="border-t border-[#E5EAF2] bg-[#F7F9FC] px-3.5 py-1.5 text-right text-[11px] font-medium text-[#64748B]">
                      Powered by Google Maps
                    </p>
                  </div>
                )}
                {!isLoadingSuggestions &&
                  !suggestionError &&
                  dropoffQuery.trim().length >= 3 &&
                  !selectedDropoff &&
                  dropoffSuggestions.length === 0 && (
                    <p role="status" className="mt-2 text-xs text-[#64748B]">
                      No matching drop-off locations found.
                    </p>
                  )}
                {selectedDropoff && (
                  <p role="status" className="mt-2 text-xs font-medium text-emerald-700">
                    Drop-off location selected.
                  </p>
                )}
              </div>

              <div>
                <label htmlFor={`individual-fare-${rideId}`} className={ui.label}>
                  Estimated individual bike-taxi fare (₹)
                </label>
                <input
                  id={`individual-fare-${rideId}`}
                  name="estimatedIndividualFare"
                  type="number"
                  required
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  value={individualFareInput}
                  onChange={(event) => {
                    setIndividualFareInput(event.target.value);
                    setDetourPreview(null);
                  }}
                  placeholder="e.g. 120"
                  className={ui.input}
                />
              </div>

              {detourPreview && !detourPreview.success && (
                <Alert tone="danger" role="alert">
                  {detourPreview.message}
                </Alert>
              )}

              {detourPreview && detourPreview.success && (
                <div className="rounded-xl border border-[#E5EAF2] bg-[#F7F9FC] p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-[#101B35]">
                      Route &amp; fare comparison
                    </p>
                    <StatusBadge
                      tone={
                        detourPreview.classification === "along_the_way"
                          ? "success"
                          : "warning"
                      }
                    >
                      {detourPreview.classification === "along_the_way"
                        ? "Along the route"
                        : "Detour required"}
                    </StatusBadge>
                  </div>

                  <p className="mt-2 text-xs text-[#64748B]">
                    Drop-off: {detourPreview.dropoffAddress}
                  </p>

                  <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg border border-[#E5EAF2] bg-white p-2.5">
                      <dt className="text-[#64748B]">Original route</dt>
                      <dd className="mt-0.5 font-semibold text-[#101B35]">
                        {formatKm(detourPreview.baselineDistanceMeters)} ·{" "}
                        {formatMinutes(detourPreview.baselineDurationSeconds)}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-[#E5EAF2] bg-white p-2.5">
                      <dt className="text-[#64748B]">Proposed shared route</dt>
                      <dd className="mt-0.5 font-semibold text-[#101B35]">
                        {formatKm(detourPreview.proposedDistanceMeters)} ·{" "}
                        {formatMinutes(detourPreview.proposedDurationSeconds)}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-[#E5EAF2] bg-white p-2.5">
                      <dt className="text-[#64748B]">Additional distance &amp; time</dt>
                      <dd className="mt-0.5 font-semibold text-amber-700">
                        +{formatKm(detourPreview.additionalDistanceMeters)} · +
                        {Math.round(detourPreview.additionalDurationSeconds / 60)} min
                      </dd>
                    </div>
                    <div className="rounded-lg border border-[#E5EAF2] bg-white p-2.5">
                      <dt className="text-[#64748B]">Estimated shared fare</dt>
                      <dd className="mt-0.5 font-semibold text-[#101B35]">
                        {currencyFormatter.format(
                          detourPreview.estimatedSharedFarePaise / 100
                        )}{" "}
                        <span className="font-normal text-[#64748B]">
                          (vs{" "}
                          {currencyFormatter.format(
                            detourPreview.individualEstimatePaise / 100
                          )}
                          )
                        </span>
                      </dd>
                    </div>
                  </dl>

                  <p className="mt-3 text-xs leading-5 text-[#172033]">
                    {(() => {
                      const affordability = classifyFareAffordability(
                        detourPreview.estimatedSharedFarePaise,
                        detourPreview.individualEstimatePaise
                      );
                      const extraMins = Math.round(
                        detourPreview.additionalDurationSeconds / 60
                      );
                      if (affordability?.category === "cheaper") {
                        return `Cheaper than solo travel: you can save ${currencyFormatter.format(
                          affordability.savingsPaise / 100
                        )}, and the shared journey takes approximately ${extraMins} additional minutes.`;
                      }
                      if (affordability?.category === "more_expensive") {
                        return `More expensive than solo travel: your estimated shared fare is ${currencyFormatter.format(
                          affordability.additionalCostPaise / 100
                        )} higher than your bike-taxi estimate, and adds approximately ${extraMins} minutes.`;
                      }
                      return `Similar price to solo travel (within ₹5 of your bike-taxi estimate), and adds approximately ${extraMins} minutes.`;
                    })()}
                  </p>
                  <p className="mt-1.5 text-[11px] text-[#64748B]">
                    Continuing sends your request with this drop-off. Host approval
                    and final fare consent happen separately.
                  </p>
                </div>
              )}

              <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => {
                    if (detourPreview?.success) {
                      selectionVersionRef.current += 1;
                      setDetourPreview(null);
                      setSelectedDropoff(null);
                      setDropoffQuery("");
                    } else {
                      setIsOpen(false);
                    }
                  }}
                  disabled={isPending || isPreviewing}
                  className={ui.buttonSecondary}
                >
                  {detourPreview?.success ? "Change drop-off" : "Cancel"}
                </button>
                {!detourPreview?.success ? (
                  <button
                    type="button"
                    disabled={
                      isPreviewing ||
                      !selectedDropoff ||
                      !individualFareInput.trim()
                    }
                    onClick={async () => {
                      if (!selectedDropoff) {
                        return;
                      }
                      const requestVersion = selectionVersionRef.current;
                      setIsPreviewing(true);
                      try {
                        const preview = await previewJoinDetourAction({
                          rideId,
                          dropoffPlaceId: selectedDropoff.placeId,
                          placesSessionToken: selectedDropoff.sessionToken,
                          estimatedIndividualFare: individualFareInput,
                        });
                        if (selectionVersionRef.current !== requestVersion) {
                          return;
                        }
                        if (preview.success) {
                          setSelectedDropoff((current) =>
                            current
                              ? {
                                  ...current,
                                  placeId: preview.dropoffPlaceId,
                                }
                              : current
                          );
                        }
                        setDetourPreview(preview);
                      } finally {
                        if (selectionVersionRef.current === requestVersion) {
                          setIsPreviewing(false);
                        }
                      }
                    }}
                    className={ui.buttonPrimary}
                  >
                    {isPreviewing ? (
                      <LoadingIndicator
                        message="Checking route..."
                        variant="inline"
                      />
                    ) : (
                      "Review route & fare"
                    )}
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={isPending}
                    aria-busy={isPending}
                    className={ui.buttonNavy}
                  >
                    {isPending ? (
                      <LoadingIndicator
                        message="Sending request..."
                        variant="inline"
                      />
                    ) : (
                      "Continue with this drop-off"
                    )}
                  </button>
                )}
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
