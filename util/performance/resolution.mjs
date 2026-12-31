import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { workerEnvironment } from "./worker-environment.mjs";
import { PACKAGE_NAME } from "../../scripts/package-identity.mjs";
import { assertCampaignResolutions } from "../owlapi-reference/comparison-campaign.mjs";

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
  const probe = fileURLToPath(
    new URL("./resolution-probe.mjs", import.meta.url),
  );
  const input = JSON.stringify(edges);
  const recheck = async () => {
    await assertCampaignResolutions(consumerDirectory, edges);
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
