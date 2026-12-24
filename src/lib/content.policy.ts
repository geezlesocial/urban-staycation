export type ContentPublicationState = "draft" | "published" | "scheduled" | "archived";

export function isPublicContent(
  status: ContentPublicationState,
  scheduledAt: string | null,
  now = Date.now(),
) {
  if (status === "published") return true;
  if (status !== "scheduled" || !scheduledAt) return false;
  const scheduledTime = Date.parse(scheduledAt);
  return Number.isFinite(scheduledTime) && scheduledTime <= now;
}
