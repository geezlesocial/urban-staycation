import { createFileRoute } from "@tanstack/react-router";
import { emailWorkerSecretMatches, runNotificationEmailWorker } from "@/lib/email-outbox.server";

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const Route = createFileRoute("/api/internal/email-worker")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const configuredSecret = process.env["EMAIL_WORKER_SECRET"];
        const authorization = request.headers.get("authorization") ?? "";
        const match = /^Bearer ([^\s]+)$/.exec(authorization);
        if (!emailWorkerSecretMatches(match?.[1] ?? null, configuredSecret))
          return json({ error: "unauthorized" }, 401);

        try {
          const result = await runNotificationEmailWorker();
          if (result.status !== "processed") return json(result, 503);
          return json(result);
        } catch {
          return json({ error: "email_worker_unavailable" }, 503);
        }
      },
    },
  },
});
