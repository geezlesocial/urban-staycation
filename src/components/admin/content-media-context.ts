import { createContext, useContext } from "react";
import type { ContentMediaItem } from "@/lib/content-media.server";

export type ContentMediaLibrary = {
  enabled: boolean | null;
  available: boolean;
  loading: boolean;
  items: ContentMediaItem[];
  hasMore: boolean;
  search: string;
  setSearch: (value: string) => void;
  mimeType: "all" | "image/jpeg" | "image/png" | "image/webp";
  setMimeType: (value: "all" | "image/jpeg" | "image/png" | "image/webp") => void;
  category:
    | "all"
    | "general"
    | "property"
    | "interior"
    | "amenity"
    | "brand"
    | "destination"
    | "offer"
    | "editorial";
  setCategory: (value: ContentMediaLibrary["category"]) => void;
  includeArchived: boolean;
  setIncludeArchived: (value: boolean) => void;
  refresh: () => Promise<void>;
  loadMore: () => Promise<void>;
};

export const MediaLibraryContext = createContext<ContentMediaLibrary | null>(null);

export function useContentMediaLibrary() {
  const library = useContext(MediaLibraryContext);
  if (!library) throw new Error("Content media operations require their media library provider.");
  return library;
}
