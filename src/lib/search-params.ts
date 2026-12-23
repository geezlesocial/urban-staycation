import { ISO_DATE } from "@/lib/format";

export type StaySearch = {
  dest?: string;
  city?: string;
  in?: string;
  out?: string;
  adults?: number;
  children?: number;
  infants?: number;
  units?: number;
  min?: number;
  max?: number;
  beds?: number;
  types?: string;
  amen?: string;
  acc?: string;
  cancel?: string;
  instant?: boolean;
  rating?: number;
  deals?: boolean;
  sort?: string;
  page?: number;
  view?: string;
};

const str = (v: unknown) =>
  typeof v === "string" && v.trim()
    ? v.trim().slice(0, 200)
    : typeof v === "number"
      ? String(v)
      : undefined;
const date = (v: unknown) => (typeof v === "string" && ISO_DATE.test(v) ? v : undefined);
const int = (v: unknown, min: number, max: number) => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : undefined;
};
const flag = (v: unknown) => (v === true || v === "true" ? true : undefined);

/** Drops undefined keys so optional fields are omitted rather than set to undefined. */
export function compact<T extends object>(obj: { [K in keyof T]?: T[K] | undefined }): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
}

export function parseStaySearch(s: Record<string, unknown>): StaySearch {
  return compact<StaySearch>({
    dest: str(s["dest"]),
    city: str(s["city"]),
    in: date(s["in"]),
    out: date(s["out"]),
    adults: int(s["adults"], 1, 16),
    children: int(s["children"], 0, 12),
    infants: int(s["infants"], 0, 6),
    units: int(s["units"], 1, 6),
    min: int(s["min"], 0, 10_000_000),
    max: int(s["max"], 0, 10_000_000),
    beds: int(s["beds"], 0, 8),
    types: str(s["types"]),
    amen: str(s["amen"]),
    acc: str(s["acc"]),
    cancel: str(s["cancel"]),
    instant: flag(s["instant"]),
    rating: int(s["rating"], 1, 5),
    deals: flag(s["deals"]),
    sort: str(s["sort"]),
    page: int(s["page"], 1, 500),
    view: str(s["view"]),
  });
}

export const csv = (v: string | undefined) =>
  v
    ? v
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean)
    : [];
export const PAGE_SIZE = 9;
