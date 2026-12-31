import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { workerEnvironment } from "./worker-environment.mjs";
import { PACKAGE_NAME } from "../../scripts/package-identity.mjs";

/**
 * Return the verified runtime edges and a physical lookup check to repeat
 * after the caller has reauthenticated the same installed bytes.
 */
export async function verifyResolution(consumerDirectory, packages) {
  const npm = createRequire(process.env.npm_execpath);
  const Arborist = npm("@npmcli/arborist");
  const npa = npm("npm-package-arg");
  // Read authenticated manifests, not the hidden lock's cached declarations.
  const tree = await new Arborist({ path: consumerDirectory }).loadActual({
    forceActual: true,
    ignoreMissing: true,
  });
  const subject = "node_modules/owlapi";
  assert.ok(Object.hasOwn(packages, subject), "Missing installed subject");
  const edges = [{ from: "", name: "owlapi", to: subject }];
  for (const [from, entry] of Object.entries(packages)) {
    if (!from) continue;
    const node = tree.inventory.get(from);
    assert.ok(
      node && !node.isLink && node.version === entry.version,
      "Missing or changed installed package at " + from,
    );
    assert.equal(
      node.package.name,
      from === subject ? PACKAGE_NAME : (entry.name ?? node.name),
      "Unexpected package identity at " + from,
    );
    for (const edge of node.edgesOut.values()) {
      if (edge.type === "dev") continue;
      const { name, to } = edge;
      // Preserve absent edges. Node can keep searching above the consumer.
      edges.push({ from, name, to: to?.location ?? null });
      if (!to && edge.optional) continue;
      assert.ok(
        to && edge.valid && Object.hasOwn(packages, to.location),
        "Unresolved or unrecorded runtime dependency " + name + " from " + from,
      );
      const spec = npa.resolve(name, edge.spec);
      assert.equal(
        to.package.name,
        spec.type === "alias" ? spec.subSpec.name : name,
        "Unexpected runtime dependency identity for " + name + " from " + from,
      );
    }
  }
  return probeResolution(consumerDirectory, edges);
}

/** Compare npm's committed graph to the authenticated physical manifests.
 * Only the application and its production closure grant worker imports. */
export async function verifyWebVowlResolution(web, packages) {
  const npm = createRequire(process.env.npm_execpath);
  const Arborist = npm("@npmcli/arborist");
  const virtual = await new Arborist({ path: web }).loadVirtual();
  const actual = await new Arborist({ path: web }).loadActual({
    forceActual: true,
    ignoreMissing: true,
  });
  const workspace = "packages/vowl";
  const link = "node_modules/vowl";
  const nodes = new Map();
  for (const from of ["", ...Object.keys(packages).sort()]) {
    const node = actual.inventory.get(from);
    const locked = virtual.inventory.get(from);
    assert.ok(node && locked, "Missing application occurrence " + from);
    if (from === link) {
      for (const item of [node, locked])
        assert.ok(item.isLink && item.target.location === workspace);
      continue;
    }
    const name = !from
      ? "webvowl"
      : from === workspace
        ? "vowl"
        : (packages[from].name ?? from.split("node_modules/").at(-1));
    assert.ok(!node.isLink && node.package.name === name);
    if (from) assert.equal(node.version, packages[from].version);
    assert.deepEqual(
      [...node.edgesOut.keys()].sort(),
      [...locked.edgesOut.keys()].sort(),
    );
    const own = [];
    for (const dependency of [...node.edgesOut.keys()].sort()) {
      const edge = node.edgesOut.get(dependency);
      const pin = locked.edgesOut.get(dependency);
      assert.equal(edge.type, pin.type);
      assert.equal(edge.rawSpec, pin.rawSpec);
      if (edge.type === "dev") {
        assert.ok(!from || from === workspace);
        // Omitted dev edges never confer permission, even for a shared target.
        if (edge.to) assert.equal(edge.to.location, pin.to?.location);
        continue;
      }
      const target = pin.to?.location;
      const present = target && Object.hasOwn(packages, target);
      assert.equal(
        edge.to?.location,
        present ? target : undefined,
        "Application dependency placement changed " +
          dependency +
          " from " +
          from,
      );
      if (edge.to) {
        assert.ok(
          edge.valid && pin.valid,
          "Invalid dependency " + dependency + " from " + from,
        );
        if (edge.to.isLink) {
          assert.ok(!from && dependency === "vowl" && target === link);
        } else {
          const spec = npm("npm-package-arg").resolve(dependency, edge.spec);
          const expected =
            spec.type === "alias" ? spec.subSpec.name : dependency;
          // The workspace uses "*" and the root override supplies its npm alias.
          if (from === workspace && dependency === "owlapi") {
            assert.equal(target, "node_modules/owlapi");
            assert.equal(edge.to.package.name, PACKAGE_NAME);
          } else assert.equal(edge.to.package.name, expected);
        }
      } else
        assert.ok(
          edge.optional && pin.optional,
          "Missing dependency " + dependency,
        );
      own.push({
        from,
        name: dependency,
        to: target === link ? workspace : (edge.to?.location ?? null),
      });
    }
    nodes.set(from, own);
  }
  const reached = new Set([""]);
  const edges = [];
  for (const from of reached) {
    for (const edge of nodes.get(from)) {
      edges.push(edge);
      if (edge.to) reached.add(edge.to);
    }
  }
  assert.deepEqual(
    reached,
    new Set(nodes.keys()),
    "Unreachable application dependency",
  );
  assert.ok(reached.has(workspace), "Missing root workspace edge");
  for (const from of ["", workspace])
    assert.ok(
      edges.some(
        (edge) =>
          edge.from === from &&
          edge.name === "owlapi" &&
          edge.to === "node_modules/owlapi",
      ),
    );
  return probeResolution(web, edges);
}

async function probeResolution(consumerDirectory, edges) {
  const probe = fileURLToPath(
    new URL("./resolution-probe.mjs", import.meta.url),
  );
  const input = JSON.stringify(edges);
  const recheck = async () => {
    // Node caches successful paths. Probe all edges together in a fresh worker environment.
    execFileSync(process.execPath, [probe], {
      input,
      cwd: consumerDirectory,
      env: workerEnvironment(),
      stdio: "pipe",
      windowsHide: true,
    });
  };
  await recheck();
  return { runtimeEdges: edges, recheck };
}
