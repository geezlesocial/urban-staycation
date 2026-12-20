import { queryOptions } from "@tanstack/react-query";
import {
  getAnnouncement,
  getFilterOptions,
  getHome,
  getStay,
  searchStays,
} from "@/lib/catalog.functions";
import type { StaySearch } from "@/lib/search-params";

export const homeQuery = queryOptions({
  queryKey: ["home"],
  queryFn: () => getHome(),
  staleTime: 60_000,
});
export const announcementQuery = queryOptions({
  queryKey: ["announcement"],
  queryFn: () => getAnnouncement(),
  staleTime: 300_000,
});
export const filterOptionsQuery = queryOptions({
  queryKey: ["filter-options"],
  queryFn: () => getFilterOptions(),
  staleTime: 300_000,
});
export const searchQuery = (s: StaySearch) =>
  queryOptions({
    queryKey: ["search", s],
    queryFn: () => searchStays({ data: s }),
    staleTime: 15_000,
  });
export const stayQuery = (slug: string) =>
  queryOptions({
    queryKey: ["stay", slug],
    queryFn: () => getStay({ data: { slug } }),
    staleTime: 30_000,
  });
