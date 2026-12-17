"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { MapPin } from "lucide-react";
import { createRide } from "@/lib/actions/rides";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import { Alert, Card, PageHeader, ui } from "@/app/components/ui";
import {
  dateTimeLocalToISOString,
  time12HourTo24Hour,
} from "@/lib/utils/date-time";
import { recMainGateDisplay } from "@/lib/locations/rec-main-gate-display";
import { createRideSchema } from "@/lib/validations/ride";

const inputClassName = ui.input;

interface DestinationSuggestion {
  placeId: string;
  mainText: string;
  secondaryText: string;
}

interface SelectedDestination {
  placeId: string;
  sessionToken: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseSuggestions(value: unknown): DestinationSuggestion[] {
  if (!isRecord(value) || !Array.isArray(value.suggestions)) {
    throw new Error("Invalid destination suggestion response.");
  }
  return value.suggestions.filter(
    (suggestion): suggestion is DestinationSuggestion =>
      isRecord(suggestion) &&
      typeof suggestion.placeId === "string" &&
      typeof suggestion.mainText === "string" &&
      typeof suggestion.secondaryText === "string"
  );
}

function FormSection({
  step,
  title,
  description,
  children,
}: {
  step: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <Card className="p-5 sm:p-7">
      <div className="mb-6 flex items-start gap-3.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-xs font-bold text-[#2563EB]">
          {step}
        </span>
        <div>
          <h2 className="text-lg font-semibold text-[#101B35]">{title}</h2>
          <p className="mt-1 text-sm text-[#64748B]">{description}</p>
        </div>
      </div>
      {children}
    </Card>
  );
}

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className={ui.label}>
        {label}
      </label>
      {children}
      {hint && <p className="mt-1.5 text-xs text-[#64748B]">{hint}</p>}
    </div>
  );
}

export default function HostRidePage() {
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [destinationQuery, setDestinationQuery] = useState("");
  const [destinationSuggestions, setDestinationSuggestions] = useState<
    DestinationSuggestion[]
  >([]);
  const [selectedDestination, setSelectedDestination] =
    useState<SelectedDestination | null>(null);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);
  const [destinationSearchError, setDestinationSearchError] = useState("");
  const isSubmittingRef = useRef(false);
  const sessionTokenRef = useRef<string | null>(null);

  useEffect(() => {
    const input = destinationQuery.trim();
    if (selectedDestination || input.length < 3) {
      return;
    }

    let cancelled = false;
    const timeout = setTimeout(async () => {
      const sessionToken =
        sessionTokenRef.current ?? window.crypto.randomUUID();
      sessionTokenRef.current = sessionToken;
      setIsLoadingSuggestions(true);
      setDestinationSearchError("");

      try {
        const response = await fetch("/api/places/autocomplete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ input, sessionToken }),
        });
        const payload: unknown = await response.json();
        if (!response.ok) {
          throw new Error(
            isRecord(payload) && typeof payload.error === "string"
              ? payload.error
              : "Destination suggestions are temporarily unavailable."
          );
        }

        const suggestions = parseSuggestions(payload);
        if (!cancelled) {
          setDestinationSuggestions(suggestions);
        }
      } catch {
        if (!cancelled) {
          setDestinationSuggestions([]);
          setDestinationSearchError(
            "Destination suggestions are temporarily unavailable. Please try again."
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
    };
  }, [destinationQuery, selectedDestination]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (isSubmittingRef.current) {
      return;
    }

    setError("");
    setSuccess("");

    const form = event.currentTarget;
    const formData = new FormData(form);
    const departureDate = formData.get("departureDate");
    const departureClock = time12HourTo24Hour(
      String(formData.get("departureHour") ?? ""),
      String(formData.get("departureMinute") ?? ""),
      String(formData.get("departurePeriod") ?? "")
    );
    const deadlineClock = time12HourTo24Hour(
      String(formData.get("joinDeadlineHour") ?? ""),
      String(formData.get("joinDeadlineMinute") ?? ""),
      String(formData.get("joinDeadlinePeriod") ?? "")
    );

    if (
      typeof departureDate !== "string" ||
      !departureClock ||
      !deadlineClock
    ) {
      setError(
        "Enter the planned pickup date and valid planned pickup and joining deadline times using an hour, minute, and AM/PM."
      );
      return;
    }

    const localDepartureTime = `${departureDate}T${departureClock}`;
    const localJoinDeadline = `${departureDate}T${deadlineClock}`;
    const departureTime = dateTimeLocalToISOString(localDepartureTime);
    const joinDeadline = dateTimeLocalToISOString(localJoinDeadline);

    if (!departureTime || !joinDeadline) {
      setError("Enter a valid planned pickup time and joining deadline.");
      return;
    }

    if (!selectedDestination) {
      setError("Select a destination from the suggestions.");
      return;
    }

    const result = createRideSchema.safeParse({
      destinationPlaceId: selectedDestination.placeId,
      placesSessionToken: selectedDestination.sessionToken,
      plannedPickupDate: departureDate,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      departureTime,
      joinDeadline,
      vehicleType: formData.get("vehicleType"),
      capacity: formData.get("capacity"),
      estimatedTotalFare: formData.get("estimatedTotalFare"),
      estimatedIndividualFare: formData.get("estimatedIndividualFare"),
      minimumGroupSize: formData.get("minimumGroupSize"),
    });

    if (!result.success) {
      setError(result.error.issues[0].message);
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);

    try {
      const response = await createRide(result.data);

      if (!response.success) {
        if (response.destinationNeedsReselection) {
          setSelectedDestination(null);
          sessionTokenRef.current = null;
        }
        setError(response.error);
        return;
      }

      form.reset();
      setDestinationQuery("");
      setSelectedDestination(null);
      setDestinationSuggestions([]);
      sessionTokenRef.current = null;
      setSuccess("Your ride has been created successfully.");
    } catch {
      setError("We couldn't submit your ride. Please check your connection and try again.");
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-transparent pb-24 text-[#172033] lg:pb-12 lg:pl-64">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <PageHeader
          eyebrow="RouteMates · Host"
          title="Host a Ride"
          description="Share your route with fellow verified students. Add your trip details and review fare information before publishing."
        />

        <form
          onSubmit={handleSubmit}
          onChange={() => {
            if (error) {
              setError("");
            }
            if (success) {
              setSuccess("");
            }
          }}
          className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]"
          aria-busy={isSubmitting}
        >
          <fieldset disabled={isSubmitting} className="min-w-0 space-y-5">
            <FormSection
              step="01"
              title="Journey details"
              description="Where are you starting and where are you headed?"
            >
              <div className="grid gap-5 sm:grid-cols-2">
                <Field
                  id="pickupLocation"
                  label="Pickup location"
                  hint="This verified pickup is fixed for all RouteMates rides."
                >
                  <output
                    id="pickupLocation"
                    className="block w-full cursor-default rounded-xl border border-[#E5EAF2] bg-[#F7F9FC] px-3.5 py-2.5 text-sm text-[#172033]"
                  >
                    <span className="flex items-center gap-1.5 font-semibold text-[#101B35]">
                      <MapPin aria-hidden="true" className="h-4 w-4 text-[#2563EB]" />
                      {recMainGateDisplay.displayName}
                    </span>
                    <span className="mt-1 block text-xs text-[#64748B]">
                      {recMainGateDisplay.formattedAddress}
                    </span>
                  </output>
                </Field>

                <Field
                  id="destination"
                  label="Destination"
                  hint="Type at least 3 characters and select a Google Places suggestion."
                >
                  <input
                    id="destination"
                    type="text"
                    required
                    minLength={3}
                    autoComplete="off"
                    role="combobox"
                    aria-autocomplete="list"
                    aria-expanded={destinationSuggestions.length > 0}
                    aria-controls="destination-suggestions"
                    aria-invalid={Boolean(destinationSearchError)}
                    value={destinationQuery}
                    onChange={(event) => {
                      const nextQuery = event.target.value;
                      setDestinationQuery(nextQuery);
                      setSelectedDestination(null);
                      setDestinationSuggestions([]);
                      setDestinationSearchError("");
                      if (nextQuery.trim().length < 3) {
                        setDestinationSuggestions([]);
                        setIsLoadingSuggestions(false);
                      }
                    }}
                    placeholder="e.g. Chennai International Airport"
                    className={inputClassName}
                  />
                  {isLoadingSuggestions && (
                    <p role="status" className="mt-2 text-xs text-[#64748B]">
                      Searching destinations...
                    </p>
                  )}
                  {destinationSearchError && (
                    <p
                      role="alert"
                      className="mt-2 text-xs text-red-700"
                    >
                      {destinationSearchError}
                    </p>
                  )}
                  {destinationSuggestions.length > 0 && (
                    <div className="mt-2 overflow-hidden rounded-xl border border-[#E5EAF2] bg-white shadow-sm">
                      <ul
                        id="destination-suggestions"
                        role="listbox"
                      >
                        {destinationSuggestions.map((suggestion) => (
                          <li
                            key={suggestion.placeId}
                            className="border-b border-[#E5EAF2] last:border-b-0"
                          >
                            <button
                              type="button"
                              role="option"
                              aria-selected={false}
                              className="w-full px-3.5 py-2.5 text-left transition hover:bg-[#F7F9FC] focus-visible:bg-[#EFF6FF] focus-visible:outline-none"
                              onClick={() => {
                                const sessionToken = sessionTokenRef.current;
                                if (!sessionToken) {
                                  setDestinationSearchError(
                                    "Please search again and select a destination."
                                  );
                                  return;
                                }
                                setSelectedDestination({
                                  placeId: suggestion.placeId,
                                  sessionToken,
                                });
                                sessionTokenRef.current = null;
                                setIsLoadingSuggestions(false);
                                setDestinationQuery(
                                  [
                                    suggestion.mainText,
                                    suggestion.secondaryText,
                                  ]
                                    .filter(Boolean)
                                    .join(", ")
                                );
                                setDestinationSuggestions([]);
                              }}
                            >
                              <span className="block text-sm font-medium text-[#101B35]">
                                {suggestion.mainText}
                              </span>
                              {suggestion.secondaryText && (
                                <span className="mt-0.5 block text-xs text-[#64748B]">
                                  {suggestion.secondaryText}
                                </span>
                              )}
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
                    !destinationSearchError &&
                    destinationQuery.trim().length >= 3 &&
                    !selectedDestination &&
                    destinationSuggestions.length === 0 && (
                      <p role="status" className="mt-2 text-xs text-[#64748B]">
                        No matching destinations found.
                      </p>
                    )}
                  {selectedDestination && (
                    <p role="status" className="mt-2 text-xs font-medium text-emerald-700">
                      Destination selected.
                    </p>
                  )}
                </Field>
              </div>
            </FormSection>

            <FormSection
              step="02"
              title="Pickup schedule"
              description="Choose when your ride is planned to pick up students and when join requests should close."
            >
              <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)]">
                <Field id="departureDate" label="Planned Pickup Date">
                  <input
                    id="departureDate"
                    name="departureDate"
                    type="date"
                    required
                    className={inputClassName}
                  />
                </Field>

                <fieldset className="min-w-0">
                  <legend className="mb-1.5 text-sm font-medium text-[#172033]">
                    Planned Pickup Time
                  </legend>
                  <div className="grid grid-cols-[minmax(4.5rem,1fr)_auto_minmax(4.5rem,1fr)_minmax(6.25rem,1.3fr)] items-end gap-3">
                    <div className="min-w-0">
                      <label
                        className="mb-1.5 block text-xs font-medium text-[#64748B]"
                        htmlFor="departureHour"
                      >
                        Hour
                      </label>
                      <input
                        id="departureHour"
                        name="departureHour"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]{1,2}"
                        maxLength={2}
                        required
                        placeholder="hh"
                        aria-describedby="departure-time-hint"
                        className={`${inputClassName} min-w-0 px-3 text-center`}
                      />
                    </div>
                    <span aria-hidden="true" className="pb-2.5 text-[#64748B]">
                      :
                    </span>
                    <div className="min-w-0">
                      <label
                        className="mb-1.5 block text-xs font-medium text-[#64748B]"
                        htmlFor="departureMinute"
                      >
                        Minute
                      </label>
                      <input
                        id="departureMinute"
                        name="departureMinute"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]{1,2}"
                        maxLength={2}
                        required
                        placeholder="mm"
                        aria-describedby="departure-time-hint"
                        className={`${inputClassName} min-w-0 px-3 text-center`}
                      />
                    </div>
                    <div className="min-w-0">
                      <label
                        className="mb-1.5 block text-xs font-medium text-[#64748B]"
                        htmlFor="departurePeriod"
                      >
                        AM/PM
                      </label>
                      <select
                        id="departurePeriod"
                        name="departurePeriod"
                        required
                        defaultValue=""
                        aria-describedby="departure-time-hint"
                        className={`${ui.select} min-w-0 px-3`}
                      >
                        <option value="" disabled>
                          Select
                        </option>
                        <option value="AM">AM</option>
                        <option value="PM">PM</option>
                      </select>
                    </div>
                  </div>
                  <p
                    id="departure-time-hint"
                    className="mt-1.5 text-xs text-[#64748B]"
                  >
                    Enter the hour and minute, then select AM or PM.
                  </p>
                </fieldset>

                <fieldset className="min-w-0 md:col-span-2">
                  <legend className="mb-1.5 text-sm font-medium text-[#172033]">
                    Join request deadline
                  </legend>
                  <p className="mb-3 text-xs text-[#64748B]">
                    Select a time on the planned pickup date. It must be in the
                    future and before the planned pickup time.
                  </p>
                  <div className="grid max-w-lg grid-cols-[minmax(4.5rem,1fr)_auto_minmax(4.5rem,1fr)_minmax(6.25rem,1.3fr)] items-end gap-3">
                    <div className="min-w-0">
                      <label
                        className="mb-1.5 block text-xs font-medium text-[#64748B]"
                        htmlFor="joinDeadlineHour"
                      >
                        Hour
                      </label>
                      <input
                        id="joinDeadlineHour"
                        name="joinDeadlineHour"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]{1,2}"
                        maxLength={2}
                        required
                        placeholder="hh"
                        className={`${inputClassName} min-w-0 px-3 text-center`}
                      />
                    </div>
                    <span aria-hidden="true" className="pb-2.5 text-[#64748B]">
                      :
                    </span>
                    <div className="min-w-0">
                      <label
                        className="mb-1.5 block text-xs font-medium text-[#64748B]"
                        htmlFor="joinDeadlineMinute"
                      >
                        Minute
                      </label>
                      <input
                        id="joinDeadlineMinute"
                        name="joinDeadlineMinute"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]{1,2}"
                        maxLength={2}
                        required
                        placeholder="mm"
                        className={`${inputClassName} min-w-0 px-3 text-center`}
                      />
                    </div>
                    <div className="min-w-0">
                      <label
                        className="mb-1.5 block text-xs font-medium text-[#64748B]"
                        htmlFor="joinDeadlinePeriod"
                      >
                        AM/PM
                      </label>
                      <select
                        id="joinDeadlinePeriod"
                        name="joinDeadlinePeriod"
                        required
                        defaultValue=""
                        className={`${ui.select} min-w-0 px-3`}
                      >
                        <option value="" disabled>
                          Select
                        </option>
                        <option value="AM">AM</option>
                        <option value="PM">PM</option>
                      </select>
                    </div>
                  </div>
                </fieldset>
              </div>
            </FormSection>

            <FormSection
              step="03"
              title="Vehicle details"
              description="Tell passengers what you are travelling in and how many seats are available."
            >
              <div className="grid gap-6 md:grid-cols-2">
                <Field
                  id="vehicleType"
                  label="Vehicle type"
                  hint="Choose whether you are travelling by auto or cab."
                >
                  <select
                    id="vehicleType"
                    name="vehicleType"
                    required
                    defaultValue=""
                    className={ui.select}
                  >
                    <option value="" disabled>
                      Select a vehicle
                    </option>
                    <option value="auto">Auto</option>
                    <option value="cab">Cab</option>
                  </select>
                </Field>

                <Field
                  id="capacity"
                  label="Maximum passengers (including host)"
                  hint="Enter the total number of people the vehicle can carry."
                >
                  <input
                    id="capacity"
                    name="capacity"
                    type="number"
                    min="2"
                    step="1"
                    required
                    placeholder="e.g. 4"
                    className={inputClassName}
                  />
                </Field>

                <div className="md:col-span-2">
                  <Field
                    id="minimumGroupSize"
                    label="Preferred minimum group size (optional)"
                    hint="Leave blank if you have no minimum group preference."
                  >
                    <input
                      id="minimumGroupSize"
                      name="minimumGroupSize"
                      type="number"
                      min="2"
                      step="1"
                      placeholder="e.g. 3"
                      className={inputClassName}
                    />
                  </Field>
                </div>
              </div>
            </FormSection>

            <FormSection
              step="04"
              title="Fare details"
              description="Add the estimated vehicle fare and your own bike-taxi comparison fare."
            >
              <div className="grid gap-5 sm:grid-cols-2">
                <Field
                  id="estimatedTotalFare"
                  label="Estimated total vehicle fare (₹)"
                  hint="The estimated fare for the whole vehicle."
                >
                  <input
                    id="estimatedTotalFare"
                    name="estimatedTotalFare"
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    placeholder="e.g. 800"
                    className={inputClassName}
                  />
                </Field>

                <Field
                  id="estimatedIndividualFare"
                  label="Estimated individual bike-taxi fare for host (₹)"
                  hint="Used to compare your personal travel savings."
                >
                  <input
                    id="estimatedIndividualFare"
                    name="estimatedIndividualFare"
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    placeholder="e.g. 300"
                    className={inputClassName}
                  />
                </Field>
              </div>
            </FormSection>

            {error && (
              <Alert tone="danger" role="alert">
                <span id="host-ride-error">{error}</span>
              </Alert>
            )}

            {success && (
              <Alert tone="success" role="status">
                {success}
              </Alert>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
              className={`${ui.buttonPrimary} w-full py-3`}
            >
              {isSubmitting ? (
                <LoadingIndicator
                  message="Creating your ride..."
                  variant="inline"
                />
              ) : (
                "Host this ride"
              )}
            </button>
          </fieldset>

          <aside className="rounded-2xl border border-[#E5EAF2] bg-white p-6 shadow-xs lg:sticky lg:top-8">
            <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-[#101B35] text-base font-bold text-white">
              ₹
            </div>
            <h2 className="text-base font-semibold text-[#101B35]">
              How shared fares work
            </h2>
            <p className="mt-2.5 text-sm leading-6 text-[#64748B]">
              RouteMates calculates each passenger&apos;s shared fare based on
              the road segments they travel. Your individual bike-taxi fare will
              be used to compare your savings.
            </p>
            <p className="mt-4 border-t border-[#E5EAF2] pt-4 text-xs leading-5 text-[#64748B]">
              Fare estimates are provided by the host. No equal split or
              distance-based fare calculation is applied by this form.
            </p>
          </aside>
        </form>
      </div>
    </main>
  );
}