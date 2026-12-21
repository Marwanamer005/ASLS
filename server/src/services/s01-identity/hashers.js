// «abstract» PasswordHasher – Open/Closed + Liskov.
// AuthenticationManager depends on PasswordHasher only; a new algorithm is a
// new subclass with the same hash()/matches() signatures (e.g. an Argon2Hasher
// from the diagram) and no manager code changes.
import bcrypt from 'bcryptjs';

export class PasswordHasher {
  // eslint-disable-next-line no-unused-vars
  async hash(password) { throw new Error('abstract'); }
  // eslint-disable-next-line no-unused-vars
  async matches(password, hash) { throw new Error('abstract'); }
}

export class BCryptHasher extends PasswordHasher {
  constructor(cost = 10) { super(); this.cost = cost; }
  hash(password) { return bcrypt.hash(password, this.cost); }       // salted bcrypt (NFR2)
  matches(password, hash) { return bcrypt.compare(password, hash); }
}
