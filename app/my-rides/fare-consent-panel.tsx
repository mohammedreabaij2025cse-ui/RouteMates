"use client";

import { useActionState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Play,
  RefreshCw,
} from "lucide-react";
import {
  consentToRideFare,
  manageDetourDecision,
  publishRideFareQuote,
  reviseRideTotalFare,
  startRide,
  type FareWorkflowState,
} from "@/lib/actions/rides";
import {
  canStartRideWithQuote,
  classifyFareAffordability,
  type FareQuoteView,
} from "@/lib/fare/quote-view";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import { Alert, StatusBadge, ui } from "@/app/components/ui";

const initialState: FareWorkflowState = { status: "idle", message: "" };
const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

function formatPaise(amount: number): string {
  return currencyFormatter.format(amount / 100);
}

function ActionMessage({ state }: { state: FareWorkflowState }) {
  if (state.status === "idle") {
    return null;
  }

  return (
    <Alert
      tone={state.status === "success" ? "success" : "danger"}
      role={state.status === "error" ? "alert" : "status"}
      className="mt-3"
    >
      {state.message}
    </Alert>
  );
}

export interface HostDetourReviewItem {
  studentId: string;
  studentName: string;
  dropoffLocation: string;
  classification: "detour_required" | "safety_limit_exceeded";
  baselineDistanceMeters: number;
  proposedDistanceMeters: number;
  additionalDistanceMeters: number;
  baselineDurationSeconds: number;
  proposedDurationSeconds: number;
  additionalDurationSeconds: number;
  estimatedSharedFarePaise: number;
  individualEstimatePaise: number;
  hostDecision: "pending" | "approved" | "rejected";
  safetyReason?: string | null;
}

export function FareConsentPanel({
  rideId,
  rideStatus,
  isHosted,
  estimatedTotalFare,
  expectedFareRevision,
  quote,
  quoteLoadError = false,
  detourReviews = [],
}: {
  rideId: string;
  rideStatus: string;
  isHosted: boolean;
  estimatedTotalFare?: number;
  expectedFareRevision?: number | null;
  quote: FareQuoteView | null;
  quoteLoadError?: boolean;
  detourReviews?: HostDetourReviewItem[];
}) {
  const [publishState, publishAction, isPublishing] = useActionState(
    publishRideFareQuote,
    initialState
  );
  const [reviseState, reviseAction, isRevising] = useActionState(
    reviseRideTotalFare,
    initialState
  );
  const [detourState, detourAction, isDecidingDetour] = useActionState(
    manageDetourDecision,
    initialState
  );
  const [consentState, consentAction, isConsenting] = useActionState(
    consentToRideFare,
    initialState
  );
  const [startState, startAction, isStarting] = useActionState(
    startRide,
    initialState
  );
  const canManageRide = ["open", "ready_to_depart"].includes(rideStatus);
  const quoteIsCurrent = quote?.status === "current";
  const hasUnapprovedDetour = detourReviews.some(
    (review) =>
      review.classification === "safety_limit_exceeded" ||
      (review.classification === "detour_required" &&
        review.hostDecision !== "approved")
  );
  const canStart = canStartRideWithQuote(quote) && !hasUnapprovedDetour;

  return (
    <section
      aria-label="Fare consent"
      className="mt-5 rounded-2xl border border-[#E5EAF2] bg-[#F7F9FC] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-[#101B35]">
            Route-based fare quote
          </h3>
          {quote && (
            <StatusBadge
              tone={
                quote.status === "current"
                  ? "success"
                  : quote.status === "expired"
                    ? "warning"
                    : "danger"
              }
            >
              {quote.status === "current"
                ? "Current"
                : quote.status === "expired"
                  ? "Expired"
                  : "Stale"}
            </StatusBadge>
          )}
        </div>

        {isHosted && canManageRide && (
          <form action={publishAction}>
            <input type="hidden" name="rideId" value={rideId} />
            <button
              type="submit"
              disabled={isPublishing}
              aria-busy={isPublishing}
              className={ui.buttonPrimary}
            >
              {isPublishing ? (
                <LoadingIndicator
                  message="Updating quote..."
                  variant="inline"
                />
              ) : (
                <>
                  <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
                  {quoteIsCurrent ? "Refresh Fare Quote" : "Generate Fare Quote"}
                </>
              )}
            </button>
          </form>
        )}
      </div>

      <ActionMessage state={publishState} />
      <ActionMessage state={detourState} />

      {isHosted && canManageRide && (
        <form
          action={reviseAction}
          className="mt-4 rounded-xl border border-[#E5EAF2] bg-white p-4"
        >
          <input type="hidden" name="rideId" value={rideId} />
          <input
            type="hidden"
            name="expectedRevision"
            value={String(expectedFareRevision ?? quote?.fareRevision ?? 1)}
          />
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <label
              htmlFor={`revise-total-fare-${rideId}`}
              className="text-xs font-semibold uppercase tracking-wide text-[#101B35]"
            >
              Revise total vehicle fare
            </label>
            {typeof estimatedTotalFare === "number" && (
              <span className="text-xs text-[#64748B]">
                Current total:{" "}
                <strong className="font-semibold text-[#101B35]">
                  {currencyFormatter.format(estimatedTotalFare)}
                </strong>
              </span>
            )}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[#64748B]">
            Enter the updated cab or auto booking total for the whole vehicle
            (not an individual passenger share). Participant contributions will
            be recalculated, and passengers with a higher share may need to
            review and consent again.
          </p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              id={`revise-total-fare-${rideId}`}
              name="estimatedTotalFare"
              type="number"
              min="0"
              max="1000000"
              step="0.01"
              required
              disabled={isRevising}
              defaultValue={
                typeof estimatedTotalFare === "number"
                  ? String(estimatedTotalFare)
                  : ""
              }
              className={`${ui.input} sm:max-w-[180px]`}
            />
            <button
              type="submit"
              disabled={isRevising}
              aria-busy={isRevising}
              className={ui.buttonSecondary}
            >
              {isRevising ? (
                <LoadingIndicator message="Updating fare..." variant="inline" />
              ) : (
                "Update Total Fare"
              )}
            </button>
          </div>
          <ActionMessage state={reviseState} />
        </form>
      )}

      {isHosted && detourReviews.length > 0 && (
        <div className="mt-4 space-y-3">
          {detourReviews.map((review) => (
            <article
              key={review.studentId}
              className={`rounded-xl border p-4 text-sm ${
                review.classification === "safety_limit_exceeded" ||
                review.hostDecision === "rejected"
                  ? "border-red-200 bg-red-50/70"
                  : "border-amber-200 bg-amber-50/70"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle
                    aria-hidden="true"
                    className={`h-4 w-4 shrink-0 ${
                      review.classification === "safety_limit_exceeded" ||
                      review.hostDecision === "rejected"
                        ? "text-red-600"
                        : "text-amber-700"
                    }`}
                  />
                  <h4 className="font-semibold text-[#101B35]">
                    {review.classification === "safety_limit_exceeded"
                      ? "Detour blocked by mandatory safety limit"
                      : review.hostDecision === "rejected"
                        ? "Detour rejected"
                        : "Detour approval required"}
                  </h4>
                </div>
                <StatusBadge tone="neutral">{review.studentName}</StatusBadge>
              </div>

              <p className="mt-2 text-xs text-[#475569]">
                Drop-off: <span className="font-medium text-[#101B35]">{review.dropoffLocation}</span>
              </p>

              <dl className="mt-3 grid gap-2.5 text-xs sm:grid-cols-3">
                <div className="rounded-lg border border-[#E5EAF2] bg-white p-2.5">
                  <dt className="text-[#64748B]">Original route</dt>
                  <dd className="mt-0.5 font-semibold text-[#101B35]">
                    {(review.baselineDistanceMeters / 1000).toFixed(1)} km ·{" "}
                    {Math.max(
                      1,
                      Math.round(review.baselineDurationSeconds / 60)
                    )}{" "}
                    min
                  </dd>
                </div>
                <div className="rounded-lg border border-[#E5EAF2] bg-white p-2.5">
                  <dt className="text-[#64748B]">Proposed shared route</dt>
                  <dd className="mt-0.5 font-semibold text-[#101B35]">
                    {(review.proposedDistanceMeters / 1000).toFixed(1)} km ·{" "}
                    {Math.max(
                      1,
                      Math.round(review.proposedDurationSeconds / 60)
                    )}{" "}
                    min
                  </dd>
                </div>
                <div className="rounded-lg border border-[#E5EAF2] bg-white p-2.5">
                  <dt className="text-[#64748B]">Additional impact</dt>
                  <dd className="mt-0.5 font-semibold text-amber-700">
                    +{(review.additionalDistanceMeters / 1000).toFixed(1)} km · +
                    {Math.round(review.additionalDurationSeconds / 60)} min
                  </dd>
                </div>
              </dl>

              <p className="mt-2.5 text-xs text-[#475569]">
                Passenger&apos;s estimated shared contribution:{" "}
                <strong className="text-[#101B35]">
                  {formatPaise(review.estimatedSharedFarePaise)}
                </strong>{" "}
                (vs individual estimate{" "}
                {formatPaise(review.individualEstimatePaise)}).
              </p>

              {review.classification === "safety_limit_exceeded" ? (
                <p className="mt-2 text-xs font-medium text-red-700" role="alert">
                  {review.safetyReason ??
                    "This detour exceeds mandatory safety limits and cannot be approved."}
                </p>
              ) : review.hostDecision === "rejected" ? (
                <p className="mt-2 text-xs font-medium text-red-700" role="status">
                  You rejected this detour. The passenger has been notified to
                  choose another drop-off or withdraw.
                </p>
              ) : (
                canManageRide && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <form action={detourAction}>
                      <input type="hidden" name="rideId" value={rideId} />
                      <input
                        type="hidden"
                        name="studentId"
                        value={review.studentId}
                      />
                      <input type="hidden" name="decision" value="approve" />
                      <button
                        type="submit"
                        disabled={isDecidingDetour}
                        className={ui.buttonSuccess}
                      >
                        Approve detour
                      </button>
                    </form>
                    <form action={detourAction}>
                      <input type="hidden" name="rideId" value={rideId} />
                      <input
                        type="hidden"
                        name="studentId"
                        value={review.studentId}
                      />
                      <input type="hidden" name="decision" value="reject" />
                      <button
                        type="submit"
                        disabled={isDecidingDetour}
                        className={ui.buttonDanger}
                      >
                        Reject detour
                      </button>
                    </form>
                  </div>
                )
              )}
            </article>
          ))}
        </div>
      )}

      {!quote ? (
        quoteLoadError ? (
          <Alert tone="warning" role="alert" className="mt-3">
            Unable to load the fare quote from the database right now. Ensure
            the fare-consent database setup is deployed, or refresh to try again.
          </Alert>
        ) : (
          <p className="mt-3 text-sm text-[#64748B]" role="status">
            {isHosted
              ? "Generate a quote after approving passengers. The quote is calculated from the route and active ride members."
              : "The host has not published a current fare quote yet."}
          </p>
        )
      ) : quote.status !== "current" ? (
        <Alert tone="warning" role="alert" className="mt-3">
          <p className="font-semibold">
            {quote.status === "expired"
              ? "This fare quote has expired and its previous fare breakdown is outdated."
              : "Ride membership, route, or fare inputs changed. The previous fare breakdown is outdated and no longer valid."}
          </p>
          <p className="mt-1 text-xs">
            {isHosted
              ? "Outdated participant prices are hidden. Click Generate Fare Quote to calculate an updated quote before starting the ride."
              : "Outdated participant prices are hidden, and prior consent does not carry over. Please wait for the host to generate an updated fare quote."}
          </p>
        </Alert>
      ) : (
        <>
          <p className="mt-2.5 flex items-center gap-1.5 text-xs text-[#64748B]">
            <Clock aria-hidden="true" className="h-3.5 w-3.5" />
            <span>
              Quote expires{" "}
              <time dateTime={quote.expiresAt} suppressHydrationWarning>
                {new Date(quote.expiresAt).toLocaleString()}
              </time>
              .
            </span>
          </p>

          <div className="mt-3 space-y-3">
            {quote.participants.map((participant, index) => {
              const passengerNumber = quote.participants
                .slice(0, index + 1)
                .filter((entry) => entry.role === "passenger").length;
              const label = isHosted
                ? participant.role === "host"
                  ? "Host"
                  : `Passenger ${passengerNumber}`
                : "Your fare breakdown";
              const consentNeeded =
                participant.role === "passenger" && participant.consentRequired;
              const isPassengerViewer =
                !isHosted && participant.role === "passenger";
              const affordability = classifyFareAffordability(
                participant.sharedFarePaise,
                participant.individualEstimatePaise
              );

              return (
                <article
                  key={participant.studentId}
                  className="rounded-xl border border-[#E5EAF2] bg-white p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-[#101B35]">
                      {label}
                    </h4>
                    {affordability?.category === "cheaper" ? (
                      <StatusBadge tone="success">
                        Save {formatPaise(affordability.savingsPaise)}
                      </StatusBadge>
                    ) : affordability?.category === "more_expensive" ? (
                      <StatusBadge tone="warning">
                        +{formatPaise(affordability.additionalCostPaise)} vs individual
                      </StatusBadge>
                    ) : affordability?.category === "similar_price" ? (
                      <StatusBadge tone="neutral">Similar price</StatusBadge>
                    ) : null}
                  </div>

                  <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                    <div className="rounded-lg bg-[#F7F9FC] p-3">
                      <dt className="text-xs text-[#64748B]">
                        Individual bike-taxi estimate
                      </dt>
                      <dd className="mt-1 font-semibold text-[#101B35]">
                        {formatPaise(participant.individualEstimatePaise)}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-[#F7F9FC] p-3">
                      <dt className="text-xs text-[#64748B]">
                        Shared ride contribution
                      </dt>
                      <dd className="mt-1 font-semibold text-[#101B35]">
                        {formatPaise(participant.sharedFarePaise)}
                      </dd>
                    </div>
                  </dl>

                  {consentNeeded ? (
                    participant.consented ? (
                      <p className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
                        {isHosted
                          ? "Passenger has consented to this exact quote."
                          : "You have consented to this exact quote."}
                      </p>
                    ) : (
                      <>
                        <p className="mt-3 text-xs font-medium text-amber-800">
                          The shared fare exceeds the individual estimate.
                          {isHosted
                            ? " This passenger must explicitly agree before the ride can start."
                            : " Your explicit agreement is required before the ride can start."}
                        </p>
                        {isPassengerViewer && (
                          <form action={consentAction} className="mt-3">
                            <input
                              type="hidden"
                              name="quoteBundleId"
                              value={quote.bundleId}
                            />
                            <button
                              type="submit"
                              disabled={isConsenting}
                              aria-busy={isConsenting}
                              className={ui.buttonSuccess}
                            >
                              {isConsenting ? (
                                <LoadingIndicator
                                  message="Recording consent..."
                                  variant="inline"
                                />
                              ) : (
                                "Agree to this fare"
                              )}
                            </button>
                          </form>
                        )}
                      </>
                    )
                  ) : (
                    <p className="mt-3 flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                      <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
                      No additional fare consent is required.
                    </p>
                  )}
                </article>
              );
            })}
          </div>
          <ActionMessage state={consentState} />
        </>
      )}

      {isHosted && canManageRide && (
        <form
          action={startAction}
          className="mt-4 border-t border-[#E5EAF2] pt-4"
        >
          <input type="hidden" name="rideId" value={rideId} />
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={isStarting || !canStart}
              aria-busy={isStarting}
              className={ui.buttonNavy}
            >
              {isStarting ? (
                <LoadingIndicator message="Starting ride..." variant="inline" />
              ) : (
                <>
                  <Play aria-hidden="true" className="h-3.5 w-3.5" />
                  Start Ride
                </>
              )}
            </button>
            {!canStart && (
              <p className="text-xs text-[#64748B]">
                Requires approved detours, a current quote, and all passenger
                consents.
              </p>
            )}
          </div>
          <ActionMessage state={startState} />
        </form>
      )}
    </section>
  );
}
