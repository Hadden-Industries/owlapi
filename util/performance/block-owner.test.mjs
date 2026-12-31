import { jest } from "@jest/globals";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  dispatchComparisonController,
  withComparisonController,
  withComparisonHostLock,
} from "../../scripts/comparison-host-lock.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import {
  blockOriginals,
  checkLaunchReceipts,
  protectedHandoff,
  reopenBlock,
} from "./block-owner.mjs";

let output;
beforeEach(async () => {
  output = await mkdtemp(join(tmpdir(), "block-owner-"));
});
afterEach(() => rm(output, { recursive: true, force: true }));

const start = {
  launchId: "original",
  roster: [{ caseId: "fixture", sampleId: "cold" }],
};
const attempt = {
  executionId: "original-attempt",
  protocols: { measurement: { ...start, toolchain: {} } },
};
const sample = {
  ...start.roster[0],
  executionId: attempt.executionId,
  wallNanos: [7],
};
const readSeal = async () =>
  JSON.parse(await readFile(join(output, "measurement-host.json"), "utf8"));

function dispatch(callback) {
  const lock = join(output, "test.sqlite");
  return withComparisonHostLock(
    () =>
      dispatchComparisonController(callback, lock, {
        requireConsumption: true,
      }),
    lock,
  );
}

test.each([false, true])(
  "reopen retains owner selection, changed reply %s",
  async (changed) => {
    const events = [];
    const input = {
      request: { action: "run" },
      environment: {},
      start,
      dispatch: { launch: comparisonIdentity(start) },
    };
    const reconstruct = jest.fn(() => "reopened");
    const owner = protectedHandoff(
      input,
      output,
      ({ grant, dispatch }) =>
        withComparisonController(grant, async () => {
          events.push("Job");
          await writeFile(
            join(output, "attempt.json"),
            JSON.stringify(attempt),
          );
          if (changed) dispatch.launch = "other";
          return {
            executionId: attempt.executionId,
            result: { handoffs: [] },
            binding: { dispatch, installations: [], acquisition: {} },
            samples: [sample],
          };
        }),
      async () => {
        events.push("host");
        return [{ kind: "final" }];
      },
      reconstruct,
    );
    input.request.action = "verify";
    await expect(dispatch(owner.dispatch)).resolves.toEqual({ handoffs: [] });
    expect(events).toEqual(["Job", "host"]);
    expect((await readSeal()).original.launch).toBe("exited");
    expect(reconstruct).not.toHaveBeenCalled();
    if (changed) {
      await expect(owner.reopen()).rejects.toThrow(
        "Changed comparison binding",
      );
      expect(reconstruct).not.toHaveBeenCalled();
    } else {
      await expect(owner.reopen()).resolves.toBe("reopened");
      expect(reconstruct.mock.calls[0][0].request.action).toBe("run");
      expect(reconstruct.mock.calls[0][1].samples).toEqual([sample]);
      await expect(owner.reopen()).rejects.toThrow(
        "Missing comparison handoff",
      );
    }
  },
);

test("interrupted native launch retains its stream without authorizing reopen", async () => {
  const owner = protectedHandoff(
    { start },
    output,
    async () => {
      throw Error("memory admission refused");
    },
    async () => [{ kind: "admission", status: "refused" }],
    jest.fn(),
  );
  await expect(dispatch(owner.dispatch)).rejects.toThrow(
    "memory admission refused",
  );
  expect((await readSeal()).original).toMatchObject({
    executionId: null,
    launch: "interrupted",
    observations: [{ kind: "admission", status: "refused" }],
  });
  await expect(owner.reopen()).rejects.toThrow("Missing comparison handoff");
});

test("a sealed launch requires each original worker digest and roster slot", async () => {
  const receipt = (value) => ({ sampleSha256: comparisonIdentity(value) });
  await mkdir(join(output, "fixture"));
  await writeFile(
    join(output, "fixture", "cold-observed.json"),
    JSON.stringify(receipt(sample)),
  );
  const check = (samples) =>
    checkLaunchReceipts(output, { start, attempt }, samples, receipt);
  await check([sample]);
  await expect(check([])).rejects.toThrow();
  await expect(check([{ ...sample, sampleId: "warm" }])).rejects.toThrow();
  await expect(check([{ ...sample, wallNanos: [8] }])).rejects.toThrow(
    "Changed native worker receipt",
  );
});

const caseId = "c".repeat(64);
const sampleId = "js-warm-0";
const observed = sampleId + "-observed.json";

async function archiveFixture() {
  const directory = join(output, caseId);
  await mkdir(directory);
  for (const name of [
    "case.json",
    "js-request.json",
    "native-request.json",
    "js-load.json",
    "native-result.json",
    observed,
  ])
    await writeFile(join(directory, name), JSON.stringify({ name }));
  return () => blockOriginals(output, [{ caseId }], [{ caseId, sampleId }]);
}

test("original pins bind both requests, the case and every launch byte", async () => {
  const collect = await archiveFixture();
  const expected = await collect();
  expect(expected).toEqual([
    { caseId, sha256: expect.stringMatching(/^[a-f0-9]{64}$/u) },
  ]);
  for (const name of [
    "case.json",
    "js-request.json",
    "native-request.json",
    "js-load.json",
    "native-result.json",
    observed,
  ]) {
    const path = join(output, caseId, name);
    const bytes = await readFile(path);
    await writeFile(path, Buffer.concat([bytes, Buffer.from("\n")]));
    expect(await collect()).not.toEqual(expected);
    await writeFile(path, bytes);
  }
  expect(await collect()).toEqual(expected);
});

test("incomplete or extended launch sets cannot provide a private handoff", async () => {
  const collect = await archiveFixture();
  const extra = join(output, caseId, "js-warm-1-observed.json");
  await writeFile(extra, "{}");
  await expect(collect()).rejects.toThrow("Changed private block evidence");
  await rm(extra);
  await rm(join(output, caseId, observed));
  await expect(collect()).rejects.toThrow("Changed private block evidence");
  const slot = { caseId, sampleId };
  await expect(blockOriginals(output, [slot], [slot, slot])).rejects.toThrow(
    "Invalid private receipt roster",
  );
  await expect(
    blockOriginals(output, [slot], [{ caseId, sampleId: "../other" }]),
  ).rejects.toThrow();
  await expect(
    blockOriginals(output, [slot], [{ caseId: "e".repeat(64), sampleId }]),
  ).rejects.toThrow("Invalid private receipt roster");
});

test("a sibling attachment alone never selects a private replay", async () => {
  const name = "block-private.json";
  const bytes = Buffer.from("{}");
  await writeFile(join(output, name), bytes);
  const replay = jest.fn();
  const pin = { name, byteLength: bytes.length, sha256: "f".repeat(64) };
  for (const change of [
    {},
    { name: "../block-private.json" },
    { executable: true },
    { byteLength: 3 },
  ])
    await expect(
      reopenBlock([], output, { ...pin, ...change }, replay),
    ).rejects.toThrow();
  expect(replay).not.toHaveBeenCalled();
});
