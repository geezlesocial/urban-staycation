import { type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Edit } from "@/lib/admin";
import type { loadAdmin } from "@/lib/admin.server";

export type DeskData = Awaited<ReturnType<typeof loadAdmin>>;
export type Save = (command: Edit) => Promise<boolean>;
export const card =
  "min-w-0 space-y-3 rounded-2xl border border-border bg-card p-5 text-sm shadow-soft [overflow-wrap:anywhere]";
export function Field({
  label,
  name,
  value,
  type = "text",
  optional = false,
  locked = false,
  step,
  min,
  max,
  children,
}: {
  label: string;
  name: string;
  value?: string | number | null | undefined;
  type?: string;
  optional?: boolean;
  locked?: boolean;
  step?: string;
  min?: number | string;
  max?: number | string;
  children?: ReactNode;
}) {
  const props = { name, defaultValue: value ?? "", required: !optional };
  return (
    <label className="grid min-w-0 content-start gap-1.5 text-sm font-semibold">
      {label}
      {children ? (
        <select {...props} className="h-10 min-w-0 rounded-lg border bg-background px-2">
          {children}
        </select>
      ) : type === "textarea" ? (
        <Textarea {...props} />
      ) : (
        <Input
          {...props}
          readOnly={locked}
          type={type}
          step={step}
          min={min}
          max={max}
          className="h-10 min-w-0 read-only:opacity-75"
        />
      )}
    </label>
  );
}
export function Form({
  submit,
  children,
  action = "Save",
}: {
  submit: (data: FormData) => unknown;
  children: ReactNode;
  action?: string;
}) {
  return (
    <form
      className="grid gap-4 pt-3 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(new FormData(event.currentTarget));
      }}
    >
      {children}
      <div className="self-end sm:col-span-full">
        <Button type="submit">{action}</Button>
      </div>
    </form>
  );
}
