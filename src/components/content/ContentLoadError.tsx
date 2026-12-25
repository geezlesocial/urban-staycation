import { Button } from "@/components/ui/button";

export function ContentLoadError({
  reset,
  unavailable = false,
}: {
  reset?: () => void;
  unavailable?: boolean;
} = {}) {
  return (
    <main
      className="container-page py-32 text-center"
      role="alert"
      data-cms-unavailable={unavailable ? "true" : undefined}
    >
      <h1 className="text-3xl font-semibold">Stories and pages are temporarily unavailable</h1>
      <p className="mx-auto mt-3 max-w-lg text-muted-foreground">
        We could not load published content. Your content has not been removed. Try again in a
        moment.
      </p>
      <Button className="mt-6" onClick={reset ?? (() => window.location.reload())}>
        Try again
      </Button>
    </main>
  );
}
