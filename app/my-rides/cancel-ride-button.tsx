"use client";

import { useActionState, type FormEvent } from "react";
import { cancelRide, type CancelRideState } from "@/lib/actions/rides";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import { Alert, ui } from "@/app/components/ui";

const initialState: CancelRideState = { status: "idle", message: "" };

export function CancelRideButton({
  rideId,
  canCancel,
}: {
  rideId: string;
  canCancel: boolean;
}) {
  const [state, formAction, isPending] = useActionState(
    cancelRide,
    initialState
  );

  function confirmCancellation(event: FormEvent<HTMLFormElement>) {
    if (
      !window.confirm(
        "Are you sure you want to cancel this ride? All participants will be notified."
      )
    ) {
      event.preventDefault();
    }
  }

  return (
    <div className="mt-5 border-t border-[#E5EAF2] pt-4">
      {canCancel && (
        <form action={formAction} onSubmit={confirmCancellation}>
          <input type="hidden" name="rideId" value={rideId} />
          <button
            type="submit"
            disabled={isPending}
            aria-busy={isPending}
            className={ui.buttonDanger}
          >
            {isPending ? (
              <LoadingIndicator
                message="Cancelling ride..."
                variant="inline"
              />
            ) : (
              "Cancel Ride"
            )}
          </button>
        </form>
      )}

      {state.status !== "idle" && (
        <Alert
          tone={state.status === "success" ? "success" : "danger"}
          role={state.status === "error" ? "alert" : "status"}
          className="mt-3"
        >
          {state.message}
        </Alert>
      )}
    </div>
  );
}
