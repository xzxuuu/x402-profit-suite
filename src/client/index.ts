// The homepage works without JavaScript. Pricing is a small enhancement from
// the live public catalog, applied only to the three services shown here.
const prices = document.querySelectorAll<HTMLElement>("[data-price-route]");
if (prices.length) {
  fetch("/pricing")
    .then((response) => {
      if (!response.ok) throw new Error("pricing unavailable");
      return response.json() as Promise<{ prices?: Record<string, unknown> }>;
    })
    .then((catalog) => {
      for (const label of prices) {
        const route = label.dataset.priceRoute;
        const price = route ? catalog.prices?.[route] : undefined;
        if (typeof price === "string" && /^\$\d+(?:\.\d{1,2})?$/.test(price)) label.textContent = `${price} / call`;
      }
    })
    .catch(() => undefined);
}
