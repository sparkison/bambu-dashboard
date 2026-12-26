import fiber from "@/assets/vase/texture-fiber.png"
import marble from "@/assets/vase/texture-marble.png"
import sparkle from "@/assets/vase/texture-sparkle.png"
import wood from "@/assets/vase/texture-wood.png"
import type { Texture } from "@/lib/filament"

/** Surface textures shaped to the vase, drawn over its shading (see scripts/render-vase.mjs). */
export const TEXTURES: Record<Texture, string> = { fiber, marble, sparkle, wood }
