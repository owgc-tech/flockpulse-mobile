import { supabase } from "@/src/lib/supabase";

/**
 * FP-343: the signed-in user's auth id, read from the local session (no
 * network call). Calendar links are stamped with it so a second account on
 * the same phone never changes the first account's entries.
 */
export async function getCurrentUserId(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.user?.id ?? null;
  } catch {
    return null;
  }
}

/** A link belongs to the current user when it has no owner (older link) or the same owner. */
export function isOwnLink(link: { ownerId?: string }, userId: string | null): boolean {
  return !link.ownerId || link.ownerId === userId;
}
