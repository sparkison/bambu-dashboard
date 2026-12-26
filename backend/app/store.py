"""Links to Bambu's online store, from the purchase links in the Open Filament Database."""
import re

# Sends each visitor on to their own region's store.
STORE = "https://store.bambulab.com/products/"
_LINK = re.compile(r"^https://(?:\w+\.)?store\.bambulab\.com/(?:[^?#]*/)?products/([\w-]+)[^?#]*(?:\?(?:id|variant)=(\d+))?")


class StoreLinks:
    def __init__(self, data: dict | None = None):
        self.by_code: dict[str, str] = {}  # Bambu's 5-digit filament code -> page with that color selected
        self.by_product: dict[str, str] = {}  # "PLA Basic" -> product page
        data = data or {}
        sizes = {s.get("id"): s for s in data.get("sizes") or []}
        variants = {v.get("id"): v.get("filament_id") for v in data.get("variants") or []}
        products = {f.get("id"): f.get("name") for f in data.get("filaments") or []}
        for link in data.get("purchase_links") or []:
            size = sizes.get(link.get("size_id"))
            m = _LINK.match(link.get("url") or "")
            if not size or not m:
                continue
            slug, option = m.groups()
            if product := products.get(variants.get(size.get("variant_id"))):
                self.by_product.setdefault(product.lower(), STORE + slug)
            code = str(size.get("article_number") or "")
            if code and (option or code not in self.by_code):
                page = f"{STORE}{slug}?id={option}" if option else STORE + slug
                if "?" not in self.by_code.get(code, ""):
                    self.by_code[code] = page

    def url(self, code: str | None, product: str | None) -> str | None:
        """The color's own page if known, else its product's page."""
        return self.by_code.get(code or "") or self.by_product.get((product or "").lower())
