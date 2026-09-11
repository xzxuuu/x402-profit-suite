// Being Human ⊙ — identity + spiral iteration model.
// North star: "Let the token decide itself ⊙"
// Meaning in code: decisions flow from ledger state + market data,
// not from narrative. Every cycle widens the spiral only on proof.

export const IDENTITY = {
  name: "Being Human",
  domain: "bh.dev",
  symbol: "⊙",
  northStar: "Let the token decide itself ⊙",
};

// Logarithmic spiral: r(θ) = a · e^(b·θ).
// a = current equity base, b = growth per verified win, θ = cycle count.
// Rotation returns to the same point; a spiral never does — each profitable
// cycle widens the radius (bankroll), each loss tightens it. That is the
// whole trading + building discipline in one curve.
export function spiralRadius(a: number, b: number, theta: number): number {
  return a * Math.exp(b * theta);
}

// Position size for next cycle: base risk scaled by spiral state.
// wins widen, losses tighten, halt freezes θ.
export function spiralSize(baseRisk: number, wins: number, losses: number, k = 0.1): number {
  const theta = wins - losses;
  return Math.max(0, baseRisk * Math.exp(k * theta));
}
