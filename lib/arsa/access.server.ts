import "server-only";
import { createHash } from "node:crypto";
import type { User } from "@supabase/supabase-js";

// Only accept a user returned by auth.getUser() and a role read from profiles.
// The release does not confer any privileges on existing users.
export function isArsaOwner(
  user: Pick<User, "email" | "email_confirmed_at" | "is_anonymous">,
  role: unknown,
): boolean {
  const identity = process.env.ARSA_OWNER_EMAIL_SHA256?.trim();
  if (role !== "admin" || user.is_anonymous || !user.email_confirmed_at || !user.email?.trim()) return false;
  if (!identity || !/^[a-f0-9]{64}$/.test(identity)) return false;
  return createHash("sha256").update(user.email.trim().toLowerCase()).digest("hex") === identity;
}
