
import { z } from "zod";

export const signupSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(2, "Name must contain at least 2 characters.")
      .max(80, "Name is too long."),

    rollNumber: z
      .string()
      .regex(/^[0-9]{13}$/, "Roll number must contain exactly 13 digits."),

    email: z
      .string()
      .trim()
      .email("Enter a valid email address.")
      .toLowerCase()
      .refine(
        (email) => email.endsWith("@rajalakshmi.edu.in"),
        "Use your college email address."
      ),

    phone: z
      .string()
      .regex(/^[0-9]{10,15}$/, "Enter a valid phone number."),

    password: z
      .string()
      .min(8, "Password must contain at least 8 characters."),

    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });

export type SignupFormData = z.infer<typeof signupSchema>;
