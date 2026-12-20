import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { subscribeNewsletter } from "@/lib/catalog.functions";

export function Newsletter() {
  const subscribe = useServerFn(subscribeNewsletter);
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: (v: { email: string; consent: true }) => subscribe({ data: v }),
  });
  const done = m.data?.ok === true;
  return (
    <section aria-labelledby="newsletter-title" className="container-page mt-24">
      <div className="grid gap-8 rounded-3xl bg-champagne-soft p-8 md:grid-cols-2 md:p-14">
        <div>
          <p className="eyebrow">Letters from the city</p>
          <h2 id="newsletter-title" className="mt-3 text-3xl font-semibold md:text-4xl">
            New stays and quiet offers, a few times a year.
          </h2>
        </div>
        {done ? (
          <p role="status" className="self-center text-lg font-semibold">
            Thank you. You are on the list.
          </p>
        ) : (
          <form
            noValidate
            className="flex flex-col gap-4 self-center"
            onSubmit={(e) => {
              e.preventDefault();
              if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
                return setError("Enter a valid email address.");
              if (!consent)
                return setError("Please tick the box to confirm you want these emails.");
              setError(null);
              m.mutate(
                { email, consent: true },
                {
                  onSuccess: (r) => {
                    if (!r.ok) setError("We could not save that. Please try again.");
                  },
                  onError: () => setError("We could not save that. Please try again."),
                },
              );
            }}
          >
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                aria-label="Email address"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "newsletter-error" : undefined}
                className="h-12 rounded-xl bg-card"
              />
              <Button
                type="submit"
                size="lg"
                className="h-12 rounded-xl px-7 font-bold"
                disabled={m.isPending}
              >
                {m.isPending ? "Saving…" : "Subscribe"}
              </Button>
            </div>
            <label className="flex items-start gap-3 text-sm text-muted-foreground">
              <Checkbox
                checked={consent}
                onCheckedChange={(v) => setConsent(v === true)}
                className="mt-0.5"
              />
              <span>
                I agree to receive emails about stays and offers and can unsubscribe at any time.
              </span>
            </label>
            {error && (
              <p
                id="newsletter-error"
                role="alert"
                className="text-sm font-semibold text-destructive"
              >
                {error}
              </p>
            )}
          </form>
        )}
      </div>
    </section>
  );
}
