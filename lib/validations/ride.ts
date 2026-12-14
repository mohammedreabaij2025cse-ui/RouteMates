import { z } from "zod";
import {
  calendarDateInTimeZone,
  isValidCalendarDate,
} from "../utils/date-time.ts";

const requiredNumber = z.preprocess(
  (value) => (value === "" || value === undefined ? NaN : Number(value)),
  z.number().finite()
);

export const createRideSchema = z
  .object({
    destinationPlaceId: z
      .string()
      .trim()
      .min(1, "Select a destination from the suggestions.")
      .max(256, "The selected destination is invalid."),

    placesSessionToken: z
      .string()
      .uuid("Select a destination from the suggestions."),

    plannedPickupDate: z
      .string()
      .refine(isValidCalendarDate, "Select a valid planned pickup date"),

    timeZone: z.string().min(1, "Select a valid time zone"),

    departureTime: z
      .string()
      .min(1, "Select the planned pickup date and time"),

    vehicleType: z.string().min(1, "Select a vehicle type"),

    capacity: requiredNumber.pipe(
      z.number().int().min(2, "Capacity must be at least 2")
    ),

    estimatedTotalFare: requiredNumber.pipe(
      z.number().nonnegative("Total fare cannot be negative")
    ),

    estimatedIndividualFare: requiredNumber.pipe(
      z.number().nonnegative("Individual fare cannot be negative")
    ),

    joinDeadline: z.string().min(1, "Select a joining deadline"),

   minimumGroupSize: z.preprocess(
   (value) => value === "" || value === undefined ? undefined : Number(value),
   z.number().int().min(2, "Minimum group size must be at least 2").optional()
   ),
  })
  .strict()
  .superRefine((data, ctx) => {
    const departure = new Date(data.departureTime);
    const deadline = new Date(data.joinDeadline);
    const now = Date.now();

    if (Number.isNaN(departure.getTime())) {
      ctx.addIssue({
        code: "custom",
        path: ["departureTime"],
        message: "Invalid planned pickup date and time",
      });
    }

    if (Number.isNaN(deadline.getTime())) {
      ctx.addIssue({
        code: "custom",
        path: ["joinDeadline"],
        message: "Invalid joining deadline",
      });
    }

    if (
      !Number.isNaN(departure.getTime()) &&
      departure.getTime() <= now
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["departureTime"],
        message: "Planned pickup date and time must be in the future",
      });
    }

    if (
      !Number.isNaN(deadline.getTime()) &&
      deadline.getTime() <= now
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["joinDeadline"],
        message: "Joining deadline must be in the future",
      });
    }

    if (
      !Number.isNaN(departure.getTime()) &&
      !Number.isNaN(deadline.getTime()) &&
      deadline >= departure
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["joinDeadline"],
        message: "Joining deadline must be before the planned pickup time",
      });
    }

    if (
      isValidCalendarDate(data.plannedPickupDate) &&
      !Number.isNaN(departure.getTime()) &&
      !Number.isNaN(deadline.getTime())
    ) {
      const departureDate = calendarDateInTimeZone(
        data.departureTime,
        data.timeZone
      );
      const deadlineDate = calendarDateInTimeZone(
        data.joinDeadline,
        data.timeZone
      );

      if (!departureDate || !deadlineDate) {
        ctx.addIssue({
          code: "custom",
          path: ["timeZone"],
          message: "Select a valid time zone",
        });
      } else if (
        departureDate !== data.plannedPickupDate ||
        deadlineDate !== data.plannedPickupDate
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["joinDeadline"],
          message:
            "The joining deadline must be on the planned pickup date",
        });
      }
    }

    if (
      data.minimumGroupSize !== undefined &&
      data.minimumGroupSize > data.capacity
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["minimumGroupSize"],
        message: "Minimum group size cannot exceed vehicle capacity",
      });
    }
  });
  
export type CreateRideInput = z.infer<typeof createRideSchema>;

export const passengerJoinRequestSchema = z.object({
  rideId: z.string().trim().min(1, "We couldn't identify this ride."),
  dropoffPlaceId: z
    .string()
    .trim()
    .min(1, "Select a drop-off location from the suggestions.")
    .max(256, "The selected drop-off location is invalid."),
  placesSessionToken: z
    .string()
    .uuid("Select a drop-off location from the suggestions."),
  estimatedIndividualFare: requiredNumber.pipe(
    z.number().positive("Estimated individual fare must be greater than ₹0.")
  ),
}).strict();

export type PassengerJoinRequestInput = z.infer<
  typeof passengerJoinRequestSchema
>;