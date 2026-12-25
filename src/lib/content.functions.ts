import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { PublishedContentUnavailableError, publishedContent } from "./content.server";

const contentKind = z.enum(["page", "post", "category"]);
const slug = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(120);

export type PublicContentResult<T> = { available: true; content: T } | { available: false };

export const getPublishedContent = createServerFn({ method: "POST" })
  .validator(z.object({ kind: contentKind, slug }))
  .handler(async ({ data }) => {
    try {
      return {
        available: true as const,
        content: await publishedContent(data.kind, data.slug),
      };
    } catch (error) {
      if (error instanceof PublishedContentUnavailableError) return { available: false as const };
      throw error;
    }
  });

export const listPublishedContent = createServerFn({ method: "POST" })
  .validator(z.object({ kind: contentKind }))
  .handler(async ({ data }) => {
    try {
      return {
        available: true as const,
        content: await publishedContent(data.kind),
      };
    } catch (error) {
      if (error instanceof PublishedContentUnavailableError) return { available: false as const };
      throw error;
    }
  });
