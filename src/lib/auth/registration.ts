import { z } from "zod";

export const registrationSchema = z
  .object({
    name: z.string().trim().min(2, "Enter your full name.").max(100, "Name is too long."),
    email: z.email("Enter a valid email address.").max(254, "Enter a valid email address."),
    password: z.string().min(8, "Use a password of at least 8 characters."),
    confirmPassword: z.string(),
  })
  .refine((fields) => fields.password === fields.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match.",
  });
