import { expect, it } from "vitest"

import { compareRainbow, filamentColor, finishOf } from "@/lib/filament"

it("guesses the finish from the product name", () => {
  const names = ["PLA Silk+", "PLA Matte", "PETG Translucent", "PLA Glow", "PLA Basic", null]
  expect(names.map(finishOf)).toEqual(["silk", "matte", "translucent", "glow", "basic", "basic"])
})

it("blends multi-color filaments and skips missing colors", () => {
  expect(filamentColor(["#7F3696FF", null, "#006EC9FF"])).toBe("linear-gradient(135deg, #7F3696, #006EC9)")
  expect(filamentColor([null, undefined])).toBeUndefined()
})

it("sorts colors like a rainbow, then browns, then neutrals, unknown last", () => {
  const sorted = ["#D6001C", "#FF6A13", "#00963F", "#0056B8", "#6F5034", "#FFFFFF", "#000000", ""]
  expect([...sorted].reverse().sort(compareRainbow)).toEqual(sorted)
})
