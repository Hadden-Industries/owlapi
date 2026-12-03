import { describe, expect, jest, test } from "@jest/globals";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "yaml";

import { freezePayload } from "../tooling/artifact-transport/payload.mjs";
import {
  MAINTENANCE_ISSUE_TITLE,
  reportMaintenanceResult,
} from "./report-maintenance-failure.mjs";

const context = Object.freeze({
  apiUrl: "https://api.github.com",
  repository: "Hadden-Industries/owlapi",
  runId: "12345",
  runAttempt: "2",
  commit: "0123456789abcdef0123456789abcdef01234567",
  serverUrl: "https://github.com",
  token: "test-token",
});
const jobs = (health) => ({
  health,
  runtime_matrix: "success",
  consumer_runtimes: "success",
});
const bot = { id: 41898282, login: "github-actions[bot]", type: "Bot" };

// GitHub's stateless installation-token format is substantially longer than
// the legacy token shape and contains JWT separators. Keep this synthetic
// credential obviously non-secret while exercising the full opaque value.
const STATELESS_INSTALLATION_TOKEN =
  "ghs_1234567890123_" +
  "a".repeat(160) +
  "." +
  "b".repeat(170) +
  "." +
  "c".repeat(170);

const response = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers(headers),
  json: async () => body,
  text: async () => JSON.stringify(body),
});

describe("maintenance finding reporter", () => {
  test("loads from the exact retained workflow payload", async () => {
    const workflow = parse(
      await readFile(
        new URL("../.github/workflows/maintenance.yml", import.meta.url),
        "utf8",
      ),
    );
    const bundle = workflow.jobs.health.steps.find(
      (step) => step.id === "reporter_bundle",
    );
    const destination = await mkdtemp(join(tmpdir(), "owlapi-reporter-"));
    try {
      await freezePayload({
        paths: bundle.with.path,
        workspace: fileURLToPath(new URL("..", import.meta.url)),
        destination,
      });
      const reporter = pathToFileURL(
        join(destination, "report-maintenance-failure.mjs"),
      );
      const loadReporter = `const reporter = await import(${JSON.stringify(reporter.href)}); process.stdout.write(typeof reporter.reportMaintenanceResult);`;
      expect(
        execFileSync(
          process.execPath,
          ["--input-type=module", "--eval", loadReporter],
          {
            cwd: destination,
            encoding: "utf8",
          },
        ),
      ).toBe("function");
    } finally {
      await rm(destination, { recursive: true, force: true });
    }
  });

  test.each(["failure", "skipped"])(
    "does not close a finding after successful health with %s consumers",
    async (consumer_runtimes) => {
      const fetchImpl = jest.fn(async (_url, options) => {
        if (options.method === "GET") return response(200, []);
        return response(201, { number: 17 });
      });
      await expect(
        reportMaintenanceResult({
          ...context,
          jobs: {
            health: "success",
            runtime_matrix: "success",
            consumer_runtimes,
          },
          fetchImpl,
        }),
      ).resolves.toEqual({ action: "CREATED", issueNumber: 17 });
      expect(
        fetchImpl.mock.calls.some(([, options]) => options.method === "PATCH"),
      ).toBe(false);
      expect(fetchImpl.mock.calls.at(-1)[1].body).toContain(
        "consumer_runtimes",
      );
    },
  );
  test("creates one stable issue for the first failed health run", async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(response(200, []))
      .mockResolvedValueOnce(response(201, { number: 17 }));

    await expect(
      reportMaintenanceResult({ ...context, jobs: jobs("failure"), fetchImpl }),
    ).resolves.toEqual({ action: "CREATED", issueNumber: 17 });

    const [, mutation] = fetchImpl.mock.calls;
    expect(mutation[0]).toBe(
      "https://api.github.com/repos/Hadden-Industries/owlapi/issues",
    );
    expect(JSON.parse(mutation[1].body)).toMatchObject({
      title: MAINTENANCE_ISSUE_TITLE,
    });
    expect(mutation[1].headers.authorization).toBe("Bearer test-token");
  });

  test("forwards stateless installation tokens as opaque credentials", async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(response(200, []))
      .mockResolvedValueOnce(response(201, { number: 17 }));

    await expect(
      reportMaintenanceResult({
        ...context,
        jobs: jobs("failure"),
        token: STATELESS_INSTALLATION_TOKEN,
        fetchImpl,
      }),
    ).resolves.toEqual({ action: "CREATED", issueNumber: 17 });

    expect(STATELESS_INSTALLATION_TOKEN).toHaveLength(520);
    for (const [, request] of fetchImpl.mock.calls) {
      expect(request.headers.authorization).toBe(
        `Bearer ${STATELESS_INSTALLATION_TOKEN}`,
      );
    }
  });

  test("adds a run-specific comment instead of creating duplicate issues", async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(
        response(200, [
          { number: 17, title: MAINTENANCE_ISSUE_TITLE, user: bot },
        ]),
      )
      .mockResolvedValueOnce(
        response(200, [
          {
            user: { id: 1, type: "User" },
            body: "<!-- owlapi-maintenance-run:12345:2 -->",
          },
        ]),
      )
      .mockResolvedValueOnce(response(201, { id: 99 }));

    await expect(
      reportMaintenanceResult({
        ...context,
        jobs: jobs("cancelled"),
        fetchImpl,
      }),
    ).resolves.toEqual({ action: "COMMENTED", issueNumber: 17 });

    expect(fetchImpl.mock.calls[2][0]).toBe(
      "https://api.github.com/repos/Hadden-Industries/owlapi/issues/17/comments",
    );
  });

  test("closes an open maintenance issue after health recovers", async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(
        response(200, [
          { number: 17, title: MAINTENANCE_ISSUE_TITLE, user: bot },
        ]),
      )
      .mockResolvedValueOnce(response(200, { number: 17, state: "closed" }));

    await expect(
      reportMaintenanceResult({ ...context, jobs: jobs("success"), fetchImpl }),
    ).resolves.toEqual({ action: "CLOSED", issueNumber: 17 });

    expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({
      state: "closed",
      state_reason: "completed",
    });
  });

  test("reconciles an ambiguous create response without retrying the write", async () => {
    const marker = "<!-- owlapi-maintenance-run:12345:2 -->";
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(response(200, []))
      .mockRejectedValueOnce(new TypeError("connection reset"))
      .mockResolvedValueOnce(
        response(200, [
          {
            number: 18,
            title: MAINTENANCE_ISSUE_TITLE,
            user: bot,
            body: `${marker}\nRecorded despite the lost response.`,
          },
        ]),
      );

    await expect(
      reportMaintenanceResult({ ...context, jobs: jobs("failure"), fetchImpl }),
    ).resolves.toEqual({ action: "RECONCILED_CREATED", issueNumber: 18 });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  test("rejects untrusted repository and result values before network access", async () => {
    const fetchImpl = jest.fn();

    await expect(
      reportMaintenanceResult({
        ...context,
        repository: "attacker/repository;echo",
        jobs: jobs("failure"),
        fetchImpl,
      }),
    ).rejects.toThrow(/repository/u);
    await expect(
      reportMaintenanceResult({
        ...context,
        jobs: jobs("unexpected"),
        fetchImpl,
      }),
    ).rejects.toThrow(/result/u);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
