import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Input } from "@/components/ui/input";

export function FaqList({
  faqs,
}: {
  faqs: { id: string; question: string; answer: string; category: string }[];
}) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t
      ? faqs.filter((f) => `${f.question} ${f.answer} ${f.category}`.toLowerCase().includes(t))
      : faqs;
  }, [faqs, q]);
  if (faqs.length === 0)
    return (
      <p className="rounded-2xl bg-card p-8 text-center text-muted-foreground shadow-soft">
        Answers to common questions will appear here soon.
      </p>
    );
  return (
    <div>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search questions"
          aria-label="Search questions"
          className="h-12 rounded-xl bg-card pl-11"
        />
      </div>
      <p className="sr-only" role="status">
        {shown.length} question{shown.length === 1 ? "" : "s"} shown
      </p>
      {shown.length === 0 ? (
        <p className="mt-6 text-sm text-muted-foreground">
          Nothing matches “{q}”. Try a different word.
        </p>
      ) : (
        <Accordion type="single" collapsible className="mt-4">
          {shown.map((f) => (
            <AccordionItem key={f.id} value={f.id}>
              <AccordionTrigger className="py-5 text-left text-base font-semibold">
                {f.question}
              </AccordionTrigger>
              <AccordionContent className="pb-5 text-sm leading-relaxed text-muted-foreground">
                {f.answer}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      )}
    </div>
  );
}
