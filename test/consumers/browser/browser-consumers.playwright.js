import { readFileSync } from "node:fs";
import { devices, expect, test } from "@playwright/test";

const BASE_URL = process.env.OWLAPI_BROWSER_BASE_URL;
if (!BASE_URL) {
  throw new Error(
    "OWLAPI_BROWSER_BASE_URL must identify the prepared local fixture server",
  );
}

const readConsumer = async (page, mode, iteratorLimited) => {
  const requests = [];
  const consoleErrors = [];
  const failedRequests = [];
  const pageErrors = [];
  page.on("request", (request) => requests.push(request.url()));
  page.on("requestfailed", (request) =>
    failedRequests.push({
      errorText: request.failure()?.errorText,
      url: request.url(),
    }),
  );
  const collectConsoleError = (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  };
  page.on("console", collectConsoleError);
  page.on("pageerror", (error) => pageErrors.push(error.message));

  const url = new URL(`${BASE_URL}/${mode}/`);
  if (iteratorLimited) url.searchParams.set("without-iterator-helpers", "");
  await page.goto(url.href);
  await page
    .waitForFunction(
      () =>
        /^(?:passed|failed)$/u.test(
          globalThis.document.body.dataset.state ?? "",
        ),
      undefined,
      { timeout: 15_000 },
    )
    .catch(() => undefined);

  const state = await page.locator("body").getAttribute("data-state");
  const error = await page.evaluate(() => globalThis.__OWLAPI_ERROR);
  expect({ consoleErrors, error, failedRequests, pageErrors, state }).toEqual({
    consoleErrors: [],
    error: undefined,
    failedRequests: [],
    pageErrors: [],
    state: "passed",
  });
  page.off("console", collectConsoleError);

  expect(
    requests.every((url) => new URL(url).origin === new URL(BASE_URL).origin),
  ).toBe(true);
  const result = await page.evaluate(() => globalThis.__OWLAPI_RESULT);
  expect(result.startupMode).toBe(
    iteratorLimited ? "iterator-limited" : "native",
  );
  return result;
};

const runConsumer = async (page, mode) => {
  const result = await readConsumer(page, mode, false);
  expect(result.bindingIdentity).toEqual({
    apibinding: true,
    formats: true,
    io: true,
    model: true,
    profiles: true,
    util: true,
    parameters: true,
    search: true,
    locality: true,
    renderer: true,
  });
  expect(Object.keys(result.documents).sort()).toEqual([
    "functional",
    "jsonld",
    "owlxml",
    "rdfxml",
    "turtle",
  ]);
  for (const document of Object.values(result.documents)) {
    expect(Number.isSafeInteger(document.axiomCount)).toBe(true);
    expect(document.axiomCount).toBeGreaterThan(0);
    expect(Number.isSafeInteger(document.importCount)).toBe(true);
  }
  const owlXmlError = {
    isXmlParseError: true,
    code: "XML_PARSE_ERROR",
    parserMessage: "The XML closing tag does not match its open element",
    line: 2,
    column: 16,
    expectedElement: "Declaration",
    observedElement: "Ontology",
  };
  expect(result.owlXmlErrors).toEqual([owlXmlError, owlXmlError]);
  const rdfXmlError = {
    ...owlXmlError,
    column: 20,
    expectedElement: "rdf:Description",
    observedElement: "rdf:RDF",
  };
  const canonicalLiteral = {
    lexicalForm: '<m:label xmlns:m="urn:markup:">one\u2028two</m:label>',
    datatype: "http://www.w3.org/1999/02/22-rdf-syntax-ns#XMLLiteral",
  };
  expect(result.rdfXmlControls).toEqual({
    literals: [canonicalLiteral, canonicalLiteral],
    errors: [rdfXmlError, rdfXmlError],
  });
  const limitedPage = await page.context().newPage();
  try {
    const limited = await readConsumer(limitedPage, mode, true);
    expect(["emulated", "native-absent"]).toContain(limited.iteratorHelpers);
    test
      .info()
      .annotations.push(
        { type: "iterator-helpers", description: limited.iteratorHelpers },
        { type: "native-cold-start", description: "passed" },
      );
  } finally {
    await limitedPage.close();
  }
  return result;
};

function expectBrowserContract(result) {
  expect(result.documentation).toEqual({ examples: 2 });
  expect(result.rc2).toMatchObject({
    behaviorProfiles: {
      "java-owlapi-5.5.1": {
        targetPublication: "append",
        partialBatch: true,
        jsonAxioms: 1,
      },
      "normative-v1": {
        targetPublication: "replace",
        partialBatch: false,
        jsonAxioms: 1,
      },
    },
    profileStatuses: ["valid", "valid", "valid"],
    localityModules: { BOTTOM: 2, TOP: 0, STAR: 0 },
    stored: { OWL_XML: 4, TURTLE: 4 },
    acquisitions: 0,
  });
  for (const document of Object.values(result.documents)) {
    expect(document.mergedAxiomCount).toBe(document.axiomCount);
    expect(document.mergedImportCount).toBe(0);
  }
  expect(result.publicModelFields).toBe(60);
  expect(result.scopedRule).toEqual({
    equal: true,
    variable: "urn:y",
    label: "browser",
    individuals: 0,
  });
  expect(result.writerConfiguration).toEqual({
    modelOnly: true,
    indentSize: 2,
    banners: false,
    defaultEquivalent: true,
    axiomCount: 2,
  });
  expect(result.acquisitionContracts).toEqual({ formats: 12, errorKinds: 4 });
  expect(result.importClosure).toEqual({
    closureCount: 4,
    importLoadCount: 3,
    directAxiomCount: 26,
    rootAnnotationCount: 1,
    anonymousIndividualCount: 4,
    formats: ["functional", "rdfxml"],
    reloadLoaderCalls: 0,
    diagnosticCount: 0,
    retainedTargetAfterFailure: true,
    sourceReaderPreserved: true,
  });
  expect(result.parserPreservation).toEqual({
    modes: ["strict", "compatible", "preserve"],
    literalCount: 5,
    formats: ["dl", "functional", "krss1"],
    storage: ["functional", "rdfxml"],
    fatalImport: true,
    source: "valid",
    literalBudget: "unverified",
  });
  expect(result.profile).toEqual({
    formal: "invalid",
    source: "invalid",
    closureCount: 2,
    sourceCodes: ["LITERAL_LEXICAL_SPACE"],
    formats: ["functional", "turtle"],
    importContext: true,
    cardinality: "9007199254740993",
    singletonOperands: 1,
    invalidXml: true,
    bounded: "unverified",
    noDeadline: "invalid",
    cooperativeAbortName: "AbortError",
    abortName: "AbortError",
    stale: true,
  });
}

function expectXmlLiteralControls(xmlControls) {
  expect(xmlControls).toHaveLength(2);
  expect(xmlControls[0]).toEqual({
    status: "valid",
    codes: [],
    unverified: [],
  });
  expect(xmlControls[1]).toEqual({
    status: "invalid",
    codes: ["XML_LITERAL_NOT_WELL_FORMED"],
    unverified: [],
  });
}

test("bundler consumes the retained package through public specifiers", async ({
  page,
}) => {
  expectBrowserContract(await runConsumer(page, "bundler"));
  // The malformed XML control can emit native browser console diagnostics.
  // Run it after the consumer smoke and check OwlAPI's typed results directly.
  expectXmlLiteralControls(
    await page.evaluate(() => globalThis.__OWLAPI_XML_LITERAL_CONTROLS()),
  );
});

test("import-map consumes the retained package through public specifiers", async ({
  page,
}) => {
  await runConsumer(page, "import-map");
  const reviewed = JSON.parse(
    readFileSync(
      new URL("./import-map/reference-import-map.json", import.meta.url),
      "utf8",
    ),
  );
  const inlineMap = page.locator('script[type="importmap"]');
  await expect(inlineMap).toHaveCount(1);
  const { integrity } = JSON.parse(await inlineMap.textContent());
  const expected = Object.fromEntries(
    Object.entries(reviewed.integrity).map(([url, pin]) => {
      const provider = "https://ga.jspm.io/";
      expect(url.startsWith(provider)).toBe(true);
      return [`./provider/ga.jspm.io/${url.slice(provider.length)}`, pin];
    }),
  );
  expect(integrity).toEqual(expected);
});

async function verifyWorkerConsumer(page, browserName) {
  const result = await runConsumer(page, "worker");
  const accepted = [{ status: "passed" }];
  if (process.platform === "win32" && browserName === "webkit") {
    // Windows Playwright WebKit's ephemeral context refuses native OPFS.
    // Blob and File byte round trips are required on this engine as well.
    accepted.push({
      status: "unavailable",
      operation: "getDirectory",
      error: "UnknownError",
    });
  }
  expect(accepted).toContainEqual(result.privateFile);
  expect(result.cooperativeAbortName).toBe("AbortError");
  expectXmlLiteralControls(result.xmlControls);
}

test("bundled DedicatedWorker returns clone-safe parsing evidence", async ({
  page,
  browserName,
  playwright,
}) => {
  if (browserName !== "webkit" || process.platform !== "linux") {
    await verifyWorkerConsumer(page, browserName);
    return;
  }
  // WebKit's ephemeral data store has no OPFS. Use a fresh temporary profile
  // for the Linux qualification so the worker must write and reload a real file.
  const context = await playwright.webkit.launchPersistentContext("", {
    ...devices["Desktop Safari"],
    serviceWorkers: "block",
  });
  try {
    await verifyWorkerConsumer(await context.newPage(), browserName);
  } finally {
    await context.close();
  }
});
