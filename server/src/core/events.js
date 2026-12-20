// Observer pattern: services publish domain events; other services subscribe.
// Example: S5 Tracking publishes "shipment.status_changed" → S6 Notification
// notifies the customer and S3 Settings delivers it to registered webhooks.
import { EventEmitter } from 'node:events';
import { keepAlive } from './scheduler.js';

class EventBus extends EventEmitter {
  publish(event, payload) {
    // Listeners run after the current request handler, so a slow subscriber never
    // blocks the response. keepAlive() lets them finish on Vercel too.
    const done = new Promise((resolve) => setImmediate(resolve)).then(() => Promise.all(
      this.listeners(event).map((listener) => Promise.resolve()
        .then(() => listener(payload))
        .catch((err) => console.error(`[events] ${event} listener failed:`, err.message))),
    ));
    keepAlive(done);
    return done;
  }
  subscribe(event, listener) {
    this.on(event, listener);
  }
}

export const events = new EventBus();
events.setMaxListeners(50);
