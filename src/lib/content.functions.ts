import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { publishedContent } from "./content.server";

const contentKind = z.enum(["page", "post", "category"]);
const slug = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(120);

export const getPublishedContent = createServerFn({ method: "POST" })
  .validator(z.object({ kind: contentKind, slug }))
  .handler(({ data }) => publishedContent(data.kind, data.slug));

export const listPublishedContent = createServerFn({ method: "POST" })
  .validator(z.object({ kind: contentKind }))
  .handler(({ data }) => publishedContent(data.kind));
