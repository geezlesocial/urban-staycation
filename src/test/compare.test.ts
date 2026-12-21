import { expect, it } from "vitest";
import { compareStay } from "@/lib/compare";
it("compares current units without blending currencies or inactive rates", () => {
  const property = {
    currency: "PHP",
    min_nights: 2,
    max_nights: 6,
    check_in_time: "14:00",
    check_out_time: "11:00",
    cancellation_policy: "flexible",
    amenities: [],
    accessibility: [],
    units: [
      { max_guests: 9, base_price_minor: 1, is_active: false },
      { max_guests: 3, base_price_minor: 250000, is_active: true },
    ],
  };
  expect(compareStay(property)[0][1]).toContain("2,500 PHP");
  expect(compareStay(property)[1][1]).toBe("3 guests");
  expect(compareStay({ ...property, units: [] })[0][1]).toBe("No active units");
});
