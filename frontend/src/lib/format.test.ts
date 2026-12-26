import { describe, expect, it } from "vitest"

import { cssColor, formatDuration, formatGrams, slotLabel } from "@/lib/format"

describe("formatDuration", () => {
  it.each([
    [0, "0m"],
    [25, "25m"],
    [59.6, "1h 00m"],
    [119.7, "2h 00m"],
    [204, "3h 24m"],
    [null, "—"],
    [-1, "—"],
  ])("%s minutes is %s", (minutes, text) => expect(formatDuration(minutes)).toBe(text))
})

it("formats weights", () => {
  expect([null, 120.4, 1000, 1090].map(formatGrams)).toEqual(["—", "120 g", "1 kg", "1.09 kg"])
})

it("converts Bambu colors to CSS", () => {
  expect(cssColor("#D6001CFF")).toBe("#D6001C")
  expect(cssColor("#D6001C80")).toBe("rgba(214, 0, 28, 0.50)")
  expect(cssColor(null)).toBe("transparent")
})

it("names AMS slots", () => {
  expect([slotLabel(0, 0), slotLabel(1, 3), slotLabel(null, 0)]).toEqual(["A1", "B4", "Ext"])
})
