export default function teardown() {
  const key = Symbol.for("owlapi.jest.comparisonHostRelease");
  globalThis[key]?.();
  delete globalThis[key];
}
