"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Inbox } from "lucide-react";
import {
  manageRideJoinRequest,
  type ManageJoinRequestState,
} from "@/lib/actions/rides";
import { LocalDepartureTime } from "@/app/find-rides/local-departure-time";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import {
  Alert,
  Card,
  EmptyState,
  StatusBadge,
  ui,
} from "@/app/components/ui";

type HostJoinRequest = {
  id: string;
  status: string;
  studentName: string;
  pickupLocation: string;
  destination: string;
  departureTime: string;
  dropoffLocation: string | null;
  estimatedIndividualFare: number | null;
};

const initialState: ManageJoinRequestState = { status: "idle", message: "" };
const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

function RequestDecisionButton({
  decision,
  disabled,
}: {
  decision: "approve" | "reject";
  disabled: boolean;
}) {
  const { pending } = useFormStatus();
  const isApproval = decision === "approve";

  return (
    <button
      type="submit"
      name="decision"
      value={decision}
      disabled={disabled}
      aria-busy={pending}
      className={isApproval ? ui.buttonSuccess : ui.buttonDanger}
    >
      {pending ? (
        <LoadingIndicator
          message={isApproval ? "Approving request..." : "Rejecting request..."}
          variant="inline"
        />
      ) : isApproval ? (
        "Approve"
      ) : (
        "Reject"
      )}
    </button>
  );
}

export function JoinRequestManager({
  requests,
}: {
  requests: HostJoinRequest[];
}) {
  const [state, formAction, isPending] = useActionState(
    manageRideJoinRequest,
    initialState
  );

  return (
    <section className="mt-10">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-[#101B35] sm:text-xl">
          Pending join requests
        </h2>
        <StatusBadge tone="neutral">{requests.length} pending</StatusBadge>
      </div>

      {state.status !== "idle" && (
        <Alert
          tone={state.status === "success" ? "success" : "danger"}
          role={state.status === "error" ? "alert" : "status"}
          className="mb-4"
        >
          {state.message}
        </Alert>
      )}

      {requests.length === 0 ? (
        <EmptyState
          icon={<Inbox aria-hidden="true" className="h-5 w-5" />}
          title="No pending join requests"
          description="New requests from fellow students to join your hosted rides will appear here."
        />
      ) : (
        <div className="grid gap-4">
          {requests.map((request) => (
            <Card key={request.id} className="p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5EAF2] pb-3">
                <div>
                  <p className="text-sm font-semibold text-[#101B35]">
                    {request.studentName}
                  </p>
                  <p className="text-xs text-[#64748B]">
                    <LocalDepartureTime value={request.departureTime} />
                  </p>
                </div>
                <StatusBadge tone="warning" className="capitalize">
                  {request.status}
                </StatusBadge>
              </div>

              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-medium text-[#64748B]">Pickup</dt>
                  <dd className="mt-0.5 font-medium text-[#172033]">
                    {request.pickupLocation}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#64748B]">
                    Destination
                  </dt>
                  <dd className="mt-0.5 font-medium text-[#172033]">
                    {request.destination}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#64748B]">
                    Individual drop-off
                  </dt>
                  <dd className="mt-0.5 font-medium text-[#172033]">
                    {request.dropoffLocation?.trim() || "Not provided"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#64748B]">
                    Estimated individual bike-taxi fare
                  </dt>
                  <dd className="mt-0.5 font-semibold text-[#101B35]">
                    {request.estimatedIndividualFare === null
                      ? "Not provided"
                      : currencyFormatter.format(
                          request.estimatedIndividualFare
                        )}
                  </dd>
                </div>
              </dl>

              <div className="mt-5 flex flex-wrap gap-3 border-t border-[#E5EAF2] pt-4">
                <form action={formAction}>
                  <input type="hidden" name="requestId" value={request.id} />
                  <RequestDecisionButton
                    decision="approve"
                    disabled={isPending}
                  />
                </form>

                <form action={formAction}>
                  <input type="hidden" name="requestId" value={request.id} />
                  <RequestDecisionButton
                    decision="reject"
                    disabled={isPending}
                  />
                </form>
              </div>
            </Card>
          ))}
        </div>
      )}
    </section>
  );
}
