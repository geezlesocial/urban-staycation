import { cn } from "@/lib/utils";

/** Skyline-in-a-window monogram. Inherits text colour; the sun and sill use champagne. */
export function Monogram({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={cn("h-9 w-9", className)} aria-hidden="true" fill="none">
      <path
        d="M8 33V16a12 12 0 0 1 24 0v17"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path d="M12.5 33v-8h4v8M17.5 33V19h4.5v14M23 33v-10.5h4.5V33" fill="currentColor" />
      <circle cx="25.5" cy="15" r="2" className="fill-champagne" />
      <path d="M5 33h30" className="stroke-champagne" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <Monogram />
      <span className="flex flex-col leading-none">
        <span className="font-display text-[1.05rem] font-semibold tracking-tight">My Urban</span>
        <span className="mt-0.5 text-[0.62rem] font-bold uppercase tracking-[0.34em] opacity-80">
          Staycation
        </span>
      </span>
    </span>
  );
}
