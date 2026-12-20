// Dependency-inversion container.
// Each service registers the controller interfaces it PROVIDES (lollipops in the
// Level 1/2 diagrams). Another service that REQUIRES one (socket) asks the
// container for it by interface name, so managers depend on interfaces only and
// never import another service's manager class (the green arrows in the
// "after SOLID" class diagrams).

const registry = new Map();

export function provide(interfaceName, implementation) {
  registry.set(interfaceName, implementation);
}

export function require_(interfaceName) {
  // Resolved lazily so services can be wired in any order.
  return new Proxy({}, {
    get(_t, prop) {
      const impl = registry.get(interfaceName);
      if (!impl) throw new Error(`Interface ${interfaceName} has no provider`);
      const v = impl[prop];
      return typeof v === 'function' ? v.bind(impl) : v;
    },
  });
}

export function providers() {
  return [...registry.keys()].sort();
}
