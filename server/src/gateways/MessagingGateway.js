// «external» Messaging Gateway – implements IMessagingGateway.
// Sends email / SMS / push. Without a paid provider in the course, messages are
// written to the server log and returned as "delivered"; the Notification
// service also stores every message in the notifications table, so the demo can
// show them in the app and in the database. Set SMTP/Twilio later by replacing
// the send() body – nothing else changes.

export class MessagingGateway {
  constructor() {
    this.sent = [];
  }

  async send(channel, to, title, message) {
    const entry = { channel, to, title, message, at: new Date().toISOString() };
    this.sent.push(entry);
    if (this.sent.length > 100) this.sent.shift();
    if (channel !== 'in_app') console.log(`[messaging:${channel}] → ${to}: ${title} – ${message}`);
    return { delivered: true };
  }
}

export const messagingGateway = new MessagingGateway();
