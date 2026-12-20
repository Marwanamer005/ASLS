// «abstract» ReorderPolicy – Strategy pattern / Open-Closed / Liskov.
// ReplenishmentManager calls policy.reorderQty(demand, available) and does not
// know which subclass it holds, so MinMaxPolicy can replace SafetyStockPolicy anywhere.

export class ReorderPolicy {
  get name() { return 'abstract'; }
  // eslint-disable-next-line no-unused-vars
  reorderQty(demand, available) { throw new Error('abstract'); }
}

/** Cover forecast demand for the lead time + coverage period, plus safety days. */
export class SafetyStockPolicy extends ReorderPolicy {
  constructor({ safetyDays = 7, leadDays = 5, coverDays = 14 } = {}) {
    super(); this.safetyDays = safetyDays; this.leadDays = leadDays; this.coverDays = coverDays;
  }
  get name() { return 'safety_stock'; }
  reorderQty(demand, available) {
    // demand = { dailyAvg, reorderPoint }
    const target = Math.ceil(demand.dailyAvg * (this.leadDays + this.coverDays + this.safetyDays));
    return Math.max(0, target - available);
  }
}

/** Classic min/max: when below min (the reorder point), refill up to max. */
export class MinMaxPolicy extends ReorderPolicy {
  constructor({ maxMultiplier = 4 } = {}) { super(); this.maxMultiplier = maxMultiplier; }
  get name() { return 'min_max'; }
  reorderQty(demand, available) {
    const min = demand.reorderPoint;
    const max = min * this.maxMultiplier;
    return available < min ? Math.max(0, max - available) : 0;
  }
}

export function policyFor(name) {
  return name === 'min_max' ? new MinMaxPolicy() : new SafetyStockPolicy();
}
