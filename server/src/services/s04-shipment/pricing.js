// «abstract» PricingPolicy – Strategy / Open-Closed. ShipmentManager "prices with"
// a PricingPolicy chosen by service level; a new tariff is a new subclass.
import { haversineKm } from '../../gateways/MapsGateway.js';

export class PricingPolicy {
  // eslint-disable-next-line no-unused-vars
  price(shipment) { throw new Error('abstract'); }
  distanceKm(shipment) {
    return haversineKm([shipment.origin.lat, shipment.origin.lng], [shipment.lat, shipment.lng]) * 1.3;
  }
}

export class StandardPricing extends PricingPolicy {
  constructor({ base = 8, ratePerKg = 1.2, ratePerKm = 0.22 } = {}) {
    super(); this.base = base; this.ratePerKg = ratePerKg; this.ratePerKm = ratePerKm;
  }
  price(s) {
    const km = this.distanceKm(s);
    const parts = { base: this.base, weight: s.weight_kg * this.ratePerKg, distance: km * this.ratePerKm };
    const total = parts.base + parts.weight + parts.distance;
    return { total: Math.round(total * 100) / 100, parts, km: Math.round(km * 10) / 10, policy: 'standard' };
  }
}

export class ExpressPricing extends StandardPricing {
  constructor({ surcharge = 15, ...rest } = {}) { super(rest); this.surcharge = surcharge; }
  price(s) {
    const p = super.price(s);
    const total = p.total + this.surcharge;
    return { ...p, parts: { ...p.parts, expressSurcharge: this.surcharge }, total: Math.round(total * 100) / 100, policy: 'express' };
  }
}

export const pricingFor = (serviceLevel) => (serviceLevel === 'express' ? new ExpressPricing() : new StandardPricing());
