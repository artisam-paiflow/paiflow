import { z } from "zod";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/auth/password-limits";
import { AnalyticsAudienceSchema } from "./schema";

const PasswordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH);
export const CreateAnalyticsAccountSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3)
    .max(32)
    .regex(/^[a-zA-Z0-9_.-]+$/),
  password: PasswordSchema,
  role: z.enum(["USER", "ADMIN"]).default("USER"),
  analyticsAudience: AnalyticsAudienceSchema,
});
export const PatchAnalyticsAccountSchema = z.object({
  role: z.enum(["USER", "ADMIN"]).optional(),
  isActive: z.boolean().optional(),
  resetPassword: PasswordSchema.optional(),
  unlock: z.boolean().optional(),
  analyticsAudience: AnalyticsAudienceSchema.optional(),
});
