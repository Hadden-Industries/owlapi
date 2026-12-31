/** Portable npm occurrence identities and reconstruction of their runtime graph. */
import assert from "node:assert/strict";
import { npmSemver } from "../../scripts/npm-semver.mjs";

const subject = "node_modules/owlapi";

/** Accept whole scoped names but never paths, Windows devices or npm tree delimiters. */
function packageName(name) {
  assert.ok(
    typeof name === "string" &&
      name.length <= 214 &&
      /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/iu.test(name) &&
      !name
        .split("/")
        .some(
          (part) =>
            part.endsWith(".") ||
            /^(?:node_modules|con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(
              part,
            ),
        ),
    "Invalid npm package name",
  );
}

const locationFor = (slots) => "node_modules/" + slots.join("/node_modules/");

/** Require canonical positions before deriving any path or fetching registry bytes. */
export function validatePins(pins) {
  assert.ok(Array.isArray(pins), "Missing saved dependency pins");
  const locations = new Map([[subject, null]]);
  const occupied = new Set([subject]);
  let previous = "";
  for (const pin of pins) {
    const { slots, name, version, integrity } = pin;
    assert.ok(
      Array.isArray(slots) && slots.length > 0,
      "Invalid dependency slots",
    );
    for (const slot of slots) packageName(slot);
    if (name !== undefined) {
      packageName(name);
      assert.notEqual(name, slots.at(-1), "Redundant alias");
    }
    assert.ok(
      typeof version === "string" && npmSemver.valid(version) === version,
      "Invalid dependency version",
    );
    assert.match(integrity, /^sha512-[A-Za-z0-9+/]{85}[AQgw]==$/u);
    const location = locationFor(slots);
    assert.ok(
      previous < location &&
        !occupied.has(location.toLowerCase()) &&
        (slots.length === 1 || locations.has(locationFor(slots.slice(0, -1)))),
      "Invalid saved dependency placement",
    );
    occupied.add(location.toLowerCase());
    locations.set(location, pin);
    previous = location;
  }
  locations.delete(subject);
  return locations;
}

/** Project the public lock, which includes optional occurrences missing from the installed tree. */
export function dependencyPins(packages) {
  const pins = [];
  for (const location of Object.keys(packages).sort()) {
    if (!location || location === subject) continue;
    const slots = location
      .slice("node_modules/".length)
      .split("/node_modules/");
    assert.equal(locationFor(slots), location);
    const { name, version, integrity } = packages[location];
    pins.push({
      slots,
      ...(name && name !== slots.at(-1) ? { name } : {}),
      version,
      integrity,
    });
  }
  return pins;
}

/** Use npm's edge semantics before ci. Reject injected and unresolved occurrences,
 * and derive optionality from every path so skipped packages remain skippable. */
export function checkPinnedGraph(npm, directory, lock) {
  const { Node } = npm("@npmcli/arborist");
  const root = new Node({ path: directory, pkg: lock.packages[""] });
  for (const [location, pkg] of Object.entries(lock.packages)) {
    if (!location) continue;
    const slots = location
      .slice("node_modules/".length)
      .split("/node_modules/");
    const name = slots.pop();
    const parent = slots.length ? root.inventory.get(locationFor(slots)) : root;
    const node = new Node({ parent, name, pkg });
    assert.equal(node.location, location);
  }
  const required = new Set();
  const reached = new Set();
  const queue = [[root.inventory.get(subject), true]];
  for (const [node, mandatory] of queue) {
    if (required.has(node) || (!mandatory && reached.has(node))) continue;
    reached.add(node);
    if (mandatory) required.add(node);
    for (const edge of node.edgesOut.values()) {
      if (!edge.to && edge.optional) continue;
      const spec = npm("npm-package-arg").resolve(edge.name, edge.spec);
      assert.ok(
        edge.valid &&
          edge.to &&
          edge.to.package.name ===
            (spec.type === "alias" ? spec.subSpec.name : edge.name),
        "Missing or inconsistent saved dependency " + edge.name,
      );
      queue.push([edge.to, mandatory && !edge.optional]);
    }
  }
  assert.equal(
    reached.size,
    Object.keys(lock.packages).length - 1,
    "Unreachable saved dependency",
  );
  for (const node of reached)
    if (!required.has(node)) lock.packages[node.location].optional = true;
}
