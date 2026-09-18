"use strict";
(() => {
  // src/client/index.ts
  var prices = document.querySelectorAll("[data-price-route]");
  if (prices.length) {
    fetch("/pricing").then((response) => {
      if (!response.ok) throw new Error("pricing unavailable");
      return response.json();
    }).then((catalog) => {
      for (const label of prices) {
        const route = label.dataset.priceRoute;
        const price = route ? catalog.prices?.[route] : void 0;
        if (typeof price === "string" && /^\$\d+(?:\.\d{1,2})?$/.test(price)) label.textContent = `${price} / call`;
      }
    }).catch(() => void 0);
  }
})();
