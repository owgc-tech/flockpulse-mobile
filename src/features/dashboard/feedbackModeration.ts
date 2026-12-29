// FP-333: who may hide/unhide a feedback comment on the Board, and the
// in-place list update. No imports, so it runs under plain tsx.
// The server is the real gate; this only decides whether to show buttons.

const ADMIN_TIER_ROLES: readonly string[] = ["ADMIN", "SR_COORDINATOR", "COORDINATOR", "COMMUNITY_SERVANT"];

export function isAdminTierRole(role: unknown): boolean {
  return typeof role === "string" && ADMIN_TIER_ROLES.includes(role);
}

// An older server sends no `id`, so there is nothing to act on.
export function canModerateEntry(role: unknown, entry: { id?: unknown }): boolean {
  return isAdminTierRole(role) && typeof entry.id === "string";
}

// Updates the list in place rather than refetching, because the server
// reshuffles the comments on every fetch.
export function setEntryHidden<T extends { rating?: { feedback: { id?: string; hidden?: boolean }[] } }>(
  stats: T,
  feedbackId: string,
  hidden: boolean
): T {
  const rating = stats.rating;
  if (!rating || !rating.feedback.some((entry) => entry.id === feedbackId)) return stats;
  return {
    ...stats,
    rating: {
      ...rating,
      feedback: rating.feedback.map((entry) => (entry.id === feedbackId ? { ...entry, hidden } : entry)),
    },
  };
}

// Never the raw error text.
export function moderationErrorMessage(err: unknown): string {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  if (code === "NOT_FOUND_IN_TENANT") return "That comment no longer exists.";
  return "Could not update that comment. Please try again.";
}
