import { jest } from "@jest/globals";
import { setImmediate } from "node:timers";
import { OWLManager } from "../../../apibinding/index.js";
import { OWLDocumentFormats } from "../../../formats/index.js";
import {
  StreamDocumentSource,
  StringDocumentSource,
} from "../../../io/index.js";
import { OWLOntologyLoaderConfiguration } from "../../../model/index.js";
import { xmlProviderDocument } from "../../../util/owlapi-reference/comparison-xml-provider.mjs";
import { owlXmlDocuments } from "../owlxml/streamDocument.js";
import { RdfXmlSyntaxAdapter } from "../rdfxml/rdfXmlSyntaxAdapter.js";
import { createXmlPreparation } from "./xmlPreparation.js";

const readXmlStream = (format, source, configuration) =>
  format === "RDF/XML"
    ? new RdfXmlSyntaxAdapter().parse(source, configuration)
    : Array.fromAsync(
        owlXmlDocuments(source, configuration, {
          check() {},
          async cooperate() {},
        }),
      );

test.each([
  [
    "OWL/XML",
    '<!DOCTYPE Ontology [<!-- ]> stays in the catalog comment --><!ENTITY ns "http://www.w3.org/2002/07/owl#">]><Ontology xmlns="&ns;"><Declaration><Class IRI="urn:catalog:A&amp;B"/></Declaration></Ontology>',
  ],
  [
    "RDF/XML",
    '<!DOCTYPE rdf:RDF [<!-- ]> stays in the catalog comment --><!ENTITY ns "http://www.w3.org/1999/02/22-rdf-syntax-ns#">]><rdf:RDF xmlns:rdf="&ns;" xmlns:owl="http://www.w3.org/2002/07/owl#"><owl:Class rdf:about="urn:catalog:A&amp;B"/></rdf:RDF>',
  ],
])(
  "automatically detects %s without examining past its complete root tag",
  async (_format, text) => {
    const maxSniffBytes = text.indexOf("&amp;") + 3;
    const bytes = new TextEncoder().encode(text);
    const chunked = new StreamDocumentSource(function* () {
      for (let offset = 0; offset < bytes.length; offset += 7)
        yield bytes.subarray(offset, offset + 7);
    });
    for (const input of [new StringDocumentSource(text), chunked]) {
      const manager = OWLManager.createOWLOntologyManager();
      const ontology = await manager.loadOntologyFromOntologyDocument(input, {
        maxSniffBytes,
      });
      expect(
        [...ontology.getClassesInSignature()].map(({ iri }) => iri.value),
      ).toEqual(["urn:catalog:A&B"]);
    }
  },
);

test.each(["normative-v1", "java-owlapi-5.5.1"])(
  "orders DTD line bytes and declaration errors consistently under %s",
  (behaviorProfileId) => {
    const config = new OWLOntologyLoaderConfiguration({
      behaviorProfileId,
      maxExpandedXmlBytes: 2,
    });
    const head = "<!DOCTYPE r [\n\n\n";
    const tail = "<!ENTITY wrong invalid>]><r/>";
    for (const pieces of [[head + tail], [head, tail]]) {
      const read = createXmlPreparation(config);
      expect(() => pieces.flatMap((piece) => [...read(piece)])).toThrow(
        expect.objectContaining({
          resource: "maxExpandedXmlBytes",
          limit: 2,
          observed: 3,
        }),
      );
    }
    const read = createXmlPreparation(config);
    expect(() => [
      ...read("<!DOCTYPE r [<!ENTITY wrong invalid>\n\n\n]><r/>"),
    ]).toThrow(expect.objectContaining({ code: "XML_PARSE_ERROR" }));
  },
);

test.each(["normative-v1", "java-owlapi-5.5.1"])(
  "orders DTD instruction targets before later retained lines in %s",
  (behaviorProfileId) => {
    const config = new OWLOntologyLoaderConfiguration({
      behaviorProfileId,
      maxExpandedXmlBytes: 2,
    });
    for (const [prefix, expected] of [
      [
        "<?xml\n\n\n?>",
        {
          code: "XML_PARSE_ERROR",
          message:
            "A processing instruction target in the XML DOCTYPE is invalid",
        },
      ],
      ["\n\n\n<?xml?>", { resource: "maxExpandedXmlBytes" }],
      ["<?note\n\n\n?>", { resource: "maxExpandedXmlBytes" }],
    ]) {
      const text = `<!DOCTYPE r [${prefix}]><r/>`;
      for (const chunks of [
        [text],
        [text.slice(0, 16), text.slice(16)],
        [...text],
      ]) {
        const read = createXmlPreparation(config);
        expect(() => chunks.flatMap((chunk) => [...read(chunk)])).toThrow(
          expect.objectContaining(expected),
        );
      }
    }
  },
);

test.each(["OWL/XML", "RDF/XML"])(
  "checks early %s attribute faults regardless of source location settings",
  async (format) => {
    const text = `<!DOCTYPE r []><r a="&missing;" ${"p".repeat(1001)}="ok"/>`;
    for (const sourceLocations of [true, false]) {
      const config = new OWLOntologyLoaderConfiguration({
        behaviorProfileId: "java-owlapi-5.5.1",
        sourceLocations,
      });
      for (const input of [
        new StringDocumentSource(text),
        new StreamDocumentSource(function* () {
          const bytes = new TextEncoder().encode(text);
          for (let offset = 0; offset < bytes.length; offset += 31)
            yield bytes.subarray(offset, offset + 31);
        }),
      ]) {
        const error = await readXmlStream(format, input, config).catch(
          (error) => error,
        );
        expect(error).toMatchObject({
          code: "XML_PARSE_ERROR",
          entityName: "missing",
        });
        if (!sourceLocations) expect(error).not.toHaveProperty("offset");
      }
    }
  },
);

test.each(["OWL/XML", "RDF/XML"])(
  "keeps the first %s attribute error before DTD defaults or malformed replacement text",
  async (format) => {
    for (const [dtd, open, parserMessage] of [
      [
        `<!ATTLIST r t CDATA "${"x".repeat(32)}">`,
        '<r broken t="ok"/>',
        "Malformed attribute: broken",
      ],
      [
        "<!ENTITY e '&#38;'>",
        "<r a='1' a='2' b='&e;'/>",
        "Duplicate attribute: a",
      ],
    ]) {
      const text = `<!DOCTYPE r [${dtd}]>${open}`;
      const configuration = new OWLOntologyLoaderConfiguration({
        behaviorProfileId: "java-owlapi-5.5.1",
        maxExpandedXmlBytes: 25,
      });
      for (const source of [
        new StringDocumentSource(text),
        new StreamDocumentSource(function* () {
          for (const byte of new TextEncoder().encode(text))
            yield Uint8Array.of(byte);
        }),
      ]) {
        await expect(
          readXmlStream(format, source, configuration),
        ).rejects.toMatchObject({
          code: "XML_PARSE_ERROR",
          parserMessage,
        });
      }
    }
  },
);

test("counts split surrogate pairs once inside DTD preparation", () => {
  const config = new OWLOntologyLoaderConfiguration({ maxExpandedXmlBytes: 7 });
  const prefix = "<!DOCTYPE r []><r>";
  for (const chunks of [[prefix + "𐐀"], [prefix + "\ud801", "\udc00"]]) {
    const read = createXmlPreparation(config);
    expect(
      chunks
        .flatMap((chunk) => [...read(chunk)])
        .map((token) => token.text)
        .join(""),
    ).toBe("<r>𐐀");
    expect(() => [...read("x")]).toThrow(
      expect.objectContaining({ resource: "maxExpandedXmlBytes", observed: 8 }),
    );
  }
});

test.each(["OWL/XML", "RDF/XML"])(
  "orders %s PI target limits and measures attribute faults after expansion",
  async (format) => {
    const name = "p".repeat(1001);
    for (const [text, options, expected] of [
      [
        `<?${name}?><r/>`,
        { maxExpandedXmlBytes: 19 },
        { resource: "maxExpandedXmlBytes", limit: 19 },
      ],
      [
        `<!DOCTYPE r [<!ENTITY x "0123456789">]><r a="&x;" ${name}="v"/>`,
        {},
        {
          resource: "maxXmlNameCodeUnits",
          offset: 1018,
          column: 1019,
          line: 1,
        },
      ],
      [
        `<!DOCTYPE r [<!ATTLIST r a NMTOKENS #IMPLIED>]><r a = " x\r\n y " ${name}="v"/>`,
        {},
        {
          resource: "maxXmlNameCodeUnits",
          offset: 1011,
          column: 1012,
          line: 1,
        },
      ],
    ]) {
      const configuration = new OWLOntologyLoaderConfiguration({
        behaviorProfileId: "java-owlapi-5.5.1",
        sourceLocations: true,
        ...options,
      });
      for (const input of [
        new StringDocumentSource(text),
        new StreamDocumentSource(function* () {
          const bytes = new TextEncoder().encode(text);
          for (let offset = 0; offset < bytes.length; offset += 20)
            yield bytes.subarray(offset, offset + 20);
        }),
      ]) {
        await expect(
          readXmlStream(format, input, configuration),
        ).rejects.toMatchObject(expected);
      }
    }
  },
);

test.each([OWLDocumentFormats.OWL_XML, OWLDocumentFormats.RDF_XML])(
  "keeps invalid DTD characters and trailing syntax ahead of a later byte refusal for $key",
  async (format) => {
    for (const behaviorProfileId of ["java-owlapi-5.5.1", "normative-v1"]) {
      for (const [declaration, message] of [
        [
          "[<!--\u0000\n\n\n-->]",
          "The XML DOCTYPE contains an invalid XML character",
        ],
        [
          "[<?probe \u0000\n\n\n?>]",
          "The XML DOCTYPE contains an invalid XML character",
        ],
        [
          "[<!ENTITY a 'x\u0000\n\n\n'>]",
          "The XML DOCTYPE contains an invalid XML character",
        ],
        [
          "[]!\n\n\n",
          "Unexpected content follows the XML DOCTYPE internal subset",
        ],
      ]) {
        const text = "<!DOCTYPE r " + declaration + "><r/>";
        for (const source of [
          new StringDocumentSource(text, { format }),
          new StreamDocumentSource(
            function* () {
              for (const byte of new TextEncoder().encode(text))
                yield Uint8Array.of(byte);
            },
            { format },
          ),
        ]) {
          const failure = await OWLManager.createOWLOntologyManager({
            behaviorProfileId,
          })
            .loadOntologyFromOntologyDocument(source, {
              maxExpandedXmlBytes: 2,
              sourceLocations: true,
            })
            .catch((error) => error);
          expect(failure.errors ?? [failure]).toContainEqual(
            expect.objectContaining({
              code: "XML_PARSE_ERROR",
              message,
              ...(text.includes("\u0000") && {
                line: 1,
                offset: text.indexOf("\u0000"),
                column: text.indexOf("\u0000") + 1,
              }),
            }),
          );
        }
      }
    }
  },
);

test.each([OWLDocumentFormats.OWL_XML, OWLDocumentFormats.RDF_XML])(
  "reports an earlier fault in discarded Java entity markup for $key",
  async (format) => {
    const name = format === OWLDocumentFormats.OWL_XML ? "Ontology" : "r:RDF";
    const root = `<${name} xmlns="http://www.w3.org/2002/07/owl#" xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:ex="urn:catalog:">`;
    for (const [markup, expected] of [
      [
        "<ex:X></Wrong>",
        {
          code: "XML_PARSE_ERROR",
          parserMessage: "The XML closing tag does not match its open element",
          expectedElement: "ex:X",
          observedElement: "Wrong",
          offset: root.length + 6,
        },
      ],
      [
        "<" + "a".repeat(1001) + ">",
        {
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxXmlNameCodeUnits",
          observed: 1001,
          offset: root.length + 1001,
        },
      ],
      ["<ex:X>", { code: "XML_PARSE_ERROR", entityName: "missing" }],
    ]) {
      const text = `<!DOCTYPE ${name} [<!ENTITY item "${markup}&missing;">]>${root}&item;</${name}>`;
      for (const source of [
        new StringDocumentSource(text, { format }),
        new StreamDocumentSource(
          function* () {
            for (const byte of new TextEncoder().encode(text))
              yield Uint8Array.of(byte);
          },
          { format },
        ),
      ]) {
        const failure = await OWLManager.createOWLOntologyManager({
          behaviorProfileId: "java-owlapi-5.5.1",
        })
          .loadOntologyFromOntologyDocument(source, { sourceLocations: true })
          .catch((error) => error);
        expect(failure.errors ?? [failure]).toContainEqual(
          expect.objectContaining(expected),
        );
      }
    }
  },
);

test("validates discarded nested entity markup with inherited namespace and depth", async () => {
  const root = '<Ontology xmlns="http://www.w3.org/2002/07/owl#">';
  const text = `<!DOCTYPE Ontology [<!ENTITY nested "<p:X></Wrong>&missing;"><!ENTITY load "<Outer xmlns:p='urn:catalog:'>&nested;">]>${root}&load;</Ontology>`;
  for (const [maxXmlNestingDepth, expected] of [
    [2, { resource: "maxXmlNestingDepth", observed: 3 }],
    [
      3,
      {
        parserMessage: "The XML closing tag does not match its open element",
        expectedElement: "p:X",
        observedElement: "Wrong",
      },
    ],
  ]) {
    const config = new OWLOntologyLoaderConfiguration({
      behaviorProfileId: "java-owlapi-5.5.1",
      sourceLocations: true,
      maxXmlNestingDepth,
    });
    await expect(
      readXmlStream("OWL/XML", new StringDocumentSource(text), config),
    ).rejects.toMatchObject(expected);
  }
});

test.each(["normative-v1", "java-owlapi-5.5.1"])(
  "a closed subset retains its declaration fault before an invalid partial tail in %s",
  (behaviorProfileId) => {
    const text = "<!DOCTYPE r [<!ENTITY a 'x' ]!\n\n\n><r/>";
    for (const maxExpandedXmlBytes of [2, 100]) {
      for (const pieces of [[text], [...text]]) {
        const read = createXmlPreparation(
          new OWLOntologyLoaderConfiguration({
            behaviorProfileId,
            maxExpandedXmlBytes,
          }),
        );
        expect(() => pieces.flatMap((piece) => [...read(piece)])).toThrow(
          "A declaration in the XML DOCTYPE is not terminated",
        );
      }
    }
  },
);

const entityInputs = (text) => [
  new StringDocumentSource(text),
  new StreamDocumentSource(function* () {
    for (const byte of new TextEncoder().encode(text))
      yield Uint8Array.of(byte);
  }),
];

test.each(["OWL/XML", "RDF/XML"])(
  "keeps discarded %s validation scoped, ordered and independent of a leading space",
  async (format) => {
    const root = format === "OWL/XML" ? "Ontology" : "r:RDF";
    const opening = `<${root} xmlns="http://www.w3.org/2002/07/owl#" xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#">`;
    for (const [value, options, expected] of [
      [
        "<A>&sub;",
        { maxXmlNestingDepth: 2 },
        { code: "XML_PARSE_ERROR", entityName: "sub" },
      ],
      [
        "<A>",
        { maxXmlNestingDepth: 1 },
        { resource: "maxXmlNestingDepth", observed: 2 },
      ],
      [
        " <A>",
        { maxXmlNestingDepth: 1 },
        { resource: "maxXmlNestingDepth", observed: 2 },
      ],
      [
        "<A>]]>123456&missing;",
        { maxExpandedXmlBytes: opening.length + 7 },
        { parserMessage: "Character data cannot contain ]]>" },
      ],
      [
        "<A>]]>123456&missing;",
        { maxExpandedXmlBytes: opening.length + 5 },
        { resource: "maxExpandedXmlBytes" },
      ],
      [
        " <A></Wrong>",
        { sourceLocations: false },
        { code: "XML_PARSE_ERROR", entityName: "load" },
      ],
    ]) {
      const text = `<!DOCTYPE ${root} [<!ENTITY sub "</A><Y><Z/></Y>"><!ENTITY load "${value}">]>${opening}&load;</${root}>`;
      const config = new OWLOntologyLoaderConfiguration({
        behaviorProfileId: "java-owlapi-5.5.1",
        ...options,
      });
      for (const input of entityInputs(text))
        await expect(
          readXmlStream(format, input, config),
        ).rejects.toMatchObject(expected);
    }
  },
);

test("applies attribute types and default values to complete Java replacement tags at the exact byte limit", async () => {
  const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
  const open = `<r:RDF xmlns:r="${rdf}" xmlns:ex="urn:catalog:">`;
  const declarations =
    "<!ATTLIST r:Description ex:label NMTOKENS #IMPLIED ex:status CDATA 'open'>";
  const item =
    '<r:Description r:about="urn:book" ex:label="  print   edition "/>';
  const dtd = `<!DOCTYPE r:RDF [${declarations}<!ENTITY item '${item}'>]>`;
  const expected =
    open +
    `<r:Description r:about="urn:book" ex:label="print edition" ex:status="open"/></r:RDF>`;
  const limit = new TextEncoder().encode(expected).length;
  for (const body of [item, "&item;"]) {
    const text = dtd + open + body + "</r:RDF>";
    for (const input of entityInputs(text)) {
      const graph = await new RdfXmlSyntaxAdapter().parse(input, {
        behaviorProfileId: "java-owlapi-5.5.1",
        maxExpandedXmlBytes: limit,
      });
      expect([...graph].map(({ object }) => object.value).sort()).toEqual([
        "open",
        "print edition",
      ]);
    }
    for (const input of entityInputs(text))
      await expect(
        new RdfXmlSyntaxAdapter().parse(input, {
          behaviorProfileId: "java-owlapi-5.5.1",
          maxExpandedXmlBytes: limit - 1,
        }),
      ).rejects.toMatchObject({
        resource: "maxExpandedXmlBytes",
        limit: limit - 1,
      });
  }
});

test("DTD namespace defaults scope the private reader before a failing child", async () => {
  const text = `<!DOCTYPE Ontology [<!ATTLIST A xmlns:p CDATA 'urn:p:'><!ENTITY nested "<p:X></Wrong>&missing;"><!ENTITY load "<A>&nested;">]><Ontology xmlns="http://www.w3.org/2002/07/owl#">&load;</Ontology>`;
  const config = new OWLOntologyLoaderConfiguration({
    behaviorProfileId: "java-owlapi-5.5.1",
    sourceLocations: true,
  });
  for (const input of entityInputs(text))
    await expect(readXmlStream("OWL/XML", input, config)).rejects.toMatchObject(
      {
        parserMessage: "The XML closing tag does not match its open element",
        expectedElement: "p:X",
        observedElement: "Wrong",
      },
    );
});

test.each(["OWL/XML", "RDF/XML"])(
  "delivers cancellation while privately validating a discarded %s entity",
  async (format) => {
    const root = format === "OWL/XML" ? "Ontology" : "r:RDF";
    const text = `<!DOCTYPE ${root} [<!ENTITY load "<Parent>${"<X/>".repeat(512)}&missing;">]><${root} xmlns="http://www.w3.org/2002/07/owl#" xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#">&load;</${root}>`;
    const controller = new AbortController();
    const stop = new Error("stop private entity validation");
    let time = 0;
    const clock = jest.spyOn(performance, "now").mockImplementation(() => time);
    try {
      const source = new StreamDocumentSource(
        function* () {
          time = 60;
          setImmediate(() => controller.abort(stop));
          yield new TextEncoder().encode(text);
        },
        {
          format:
            format === "OWL/XML"
              ? OWLDocumentFormats.OWL_XML
              : OWLDocumentFormats.RDF_XML,
        },
      );
      const configuration = new OWLOntologyLoaderConfiguration({
        behaviorProfileId: "java-owlapi-5.5.1",
        signal: controller.signal,
        timeoutMs: 10000,
      });
      const read =
        format === "OWL/XML"
          ? OWLManager.createOWLOntologyManager({
              behaviorProfileId: "java-owlapi-5.5.1",
            }).loadOntologyFromOntologyDocument(source, configuration)
          : new RdfXmlSyntaxAdapter().parse(source, configuration);
      await expect(read).rejects.toBe(stop);
    } finally {
      clock.mockRestore();
    }
  },
);

test.each(["OWL/XML", "RDF/XML"])(
  "resolves one referenced DTD default once across multiple %s elements",
  async (format) => {
    const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
    const root = format === "OWL/XML" ? "Ontology" : "r:RDF";
    const item = format === "OWL/XML" ? "Declaration" : "r:Description";
    const text = `<!DOCTYPE ${root} [<!ENTITY ns "urn:vocab:"><!ATTLIST ${item} xmlns:f CDATA "&ns;"><!ENTITY load "<${item}/><${item}/>">]><${root} xmlns:r="${rdf}" xmlns="http://www.w3.org/2002/07/owl#">&load;</${root}>`;
    const config = new OWLOntologyLoaderConfiguration({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    for (const source of entityInputs(text))
      await expect(
        readXmlStream(format, source, config.setEntityExpansionLimit("2")),
      ).resolves.toBeDefined();
    for (const source of entityInputs(
      text.replace(`ATTLIST ${item}`, "ATTLIST absent"),
    ))
      await expect(
        readXmlStream(format, source, config.setEntityExpansionLimit("1")),
      ).rejects.toMatchObject({
        resource: "entityExpansionLimit",
        observed: 2,
      });
  },
);

test.each(["OWL/XML", "RDF/XML"])(
  "counts authored %s attributes separately from synthesized defaults",
  async (format) => {
    const root = format === "OWL/XML" ? "Ontology" : "r:RDF";
    const item = format === "OWL/XML" ? "Declaration" : "r:Description";
    const config = new OWLOntologyLoaderConfiguration({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    for (const count of [200, 201]) {
      const attributes = Array.from(
        { length: count },
        (_, i) => ` f:a${i}='v'`,
      ).join("");
      const text = `<!DOCTYPE ${root} [<!ATTLIST ${item} xmlns:f CDATA "urn:vocab:"><!ENTITY load "<${item}${attributes}/>">]><${root} xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://www.w3.org/2002/07/owl#">&load;</${root}>`;
      for (const body of [
        text,
        text.replace("&load;", `<${item}${attributes}/>`),
      ])
        for (const source of entityInputs(body)) {
          const read = readXmlStream(format, source, config);
          if (count === 200) await expect(read).resolves.toBeDefined();
          else
            await expect(read).rejects.toMatchObject({
              resource: "maxAttributesPerElement",
              limit: 200,
              observed: 201,
            });
        }
    }
  },
);

test.each(["OWL/XML", "RDF/XML"])(
  "keeps malformed %s replacement attributes before default bytes",
  async (format) => {
    const root = format === "OWL/XML" ? "r" : "r:RDF";
    const opening =
      root === "r"
        ? "<r>"
        : '<r:RDF xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#">';
    const config = new OWLOntologyLoaderConfiguration({
      behaviorProfileId: "java-owlapi-5.5.1",
      sourceLocations: true,
      maxExpandedXmlBytes: opening.length + 24,
    });
    const dtd = `<!DOCTYPE ${root} [<!ATTLIST A b CDATA "${"x".repeat(30)}"><!ENTITY load "<A a='<'/>">]>`;
    for (const body of ["&load;", "<A a='<'/>"])
      for (const input of entityInputs(dtd + `${opening}${body}</${root}>`))
        await expect(
          readXmlStream(format, input, config),
        ).rejects.toMatchObject({
          code: "XML_PARSE_ERROR",
          parserMessage: "An attribute value cannot contain <",
          offset: opening.length + 6,
        });
  },
);

test.each(["OWL/XML", "RDF/XML"])(
  "reports the owner of the earlier discarded %s token",
  async (format) => {
    const config = new OWLOntologyLoaderConfiguration({
      behaviorProfileId: "java-owlapi-5.5.1",
      sourceLocations: false,
    });
    const root = format === "OWL/XML" ? "Ontology" : "r:RDF";
    const text = `<!DOCTYPE ${root} [<!ENTITY sub "<B>"><!ENTITY load "<A></Wrong>&sub;">]><${root} xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://www.w3.org/2002/07/owl#">&load;</${root}>`;
    for (const source of entityInputs(text))
      await expect(readXmlStream(format, source, config)).rejects.toMatchObject(
        {
          parserMessage: "The XML closing tag does not match its open element",
          entityName: "load",
        },
      );
  },
);

test("reuses a referenced default while charging its emitted UTF-8 bytes at each insertion", () => {
  const dtd =
    '<!DOCTYPE r [<!ENTITY name "é"><!ATTLIST a label CDATA "&name;"><!ENTITY pair "<a/><a/>">]>';
  const expected = '<r><a label="é"/><a label="é"/></r>';
  const limit = new TextEncoder().encode(expected).length;
  const read = (maxExpandedXmlBytes) =>
    createXmlPreparation(
      new OWLOntologyLoaderConfiguration({
        behaviorProfileId: "java-owlapi-5.5.1",
        maxExpandedXmlBytes,
      }).setEntityExpansionLimit("2"),
    );
  const input = dtd + "<r>&pair;</r>";
  expect(
    [...read(limit)(input, true)].map((token) => token.text).join(""),
  ).toBe(expected);
  expect(() => [...read(limit - 1)(input, true)]).toThrow(
    expect.objectContaining({
      resource: "maxExpandedXmlBytes",
      limit: limit - 1,
      observed: limit,
    }),
  );
});

test.each(["java-owlapi-5.5.1", "normative-v1"])(
  "rejects malformed attribute joins but admits an intact nested namespace reference in %s",
  async (behaviorProfileId) => {
    const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
    const config = new OWLOntologyLoaderConfiguration({ behaviorProfileId });
    for (const reference of ["&#38;&tail;", "&ns;"]) {
      const text = `<!DOCTYPE r:RDF [<!ENTITY ns "urn:catalog:"><!ENTITY tail "ns;"><!ENTITY node "<r:Description xmlns:f='${reference}' r:about='urn:item' f:name='title'/>">]><r:RDF xmlns:r="${rdf}">&node;</r:RDF>`;
      for (const source of entityInputs(text)) {
        const read = new RdfXmlSyntaxAdapter().parse(source, config);
        if (reference === "&ns;")
          expect([...(await read)][0].predicate.value).toBe("urn:catalog:name");
        else
          await expect(read).rejects.toMatchObject({ code: "XML_PARSE_ERROR" });
      }
    }
  },
);

function javaEntityLoads(
  format,
  subset,
  content,
  limit,
  sourceLocations = true,
) {
  const rdf = format === OWLDocumentFormats.RDF_XML;
  const root = rdf ? "r:RDF" : "Ontology";
  const text = `<!DOCTYPE ${root} [${subset}]><${root} xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:s="http://www.w3.org/2000/01/rdf-schema#" xmlns:o="http://www.w3.org/2002/07/owl#" xmlns="http://www.w3.org/2002/07/owl#">${content}</${root}>`;
  return [
    new StringDocumentSource(text, { format }),
    new StreamDocumentSource(
      function* () {
        const bytes = new TextEncoder().encode(text);
        const size = bytes.length > 10000 ? 511 : 1;
        for (let offset = 0; offset < bytes.length; offset += size)
          yield bytes.subarray(offset, offset + size);
      },
      { format },
    ),
  ].map((source) => () => {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    const config = new OWLOntologyLoaderConfiguration({
      behaviorProfileId: "java-owlapi-5.5.1",
      sourceLocations,
    }).setEntityExpansionLimit(String(limit));
    return manager.loadOntologyFromOntologyDocument(source, config);
  });
}

describe.each([OWLDocumentFormats.OWL_XML, OWLDocumentFormats.RDF_XML])(
  "Java $key ordered entity admission",
  (format) => {
    const annotation =
      format === OWLDocumentFormats.RDF_XML
        ? '<o:Ontology r:about="urn:test"><s:label>&x;&x;</s:label></o:Ontology>'
        : '<Annotation><AnnotationProperty IRI="http://www.w3.org/2000/01/rdf-schema#label"/><Literal>&x;&x;</Literal></Annotation>';
    const definition = "<!ATTLIST A id CDATA '&x;'>";
    const expectFailure = async (
      subset,
      content,
      limit,
      details,
      locations = true,
    ) => {
      for (const run of javaEntityLoads(
        format,
        subset,
        content,
        limit,
        locations,
      )) {
        const failure = await run().catch((error) => error);
        expect(failure.errors ?? [failure]).toContainEqual(
          expect.objectContaining(details),
        );
      }
    };
    test.each([
      ["&#65;", 17000],
      ["&amp;", 10600],
    ])(
      "charges provider code units for a declared %s replacement and its default",
      async (atom, count) => {
        const subset = `<!ENTITY x "${atom.repeat(count)}">` + definition;
        for (const run of javaEntityLoads(format, subset, "", 2))
          await expect(run()).resolves.toBeDefined();
      },
    );

    test("admits exactly 100000 provider units across a declaration and a referenced default", async () => {
      const subset = `<!ENTITY x "${"&amp;".repeat(11111)}">` + definition;
      for (const run of javaEntityLoads(
        format,
        subset + "<!ENTITY y 'a'>",
        "",
        2,
      ))
        await expect(run()).resolves.toBeDefined();
      await expectFailure(subset + "<!ENTITY y 'aa'>", "", 2, {
        resource: "maxTotalEntityCodeUnits",
        observed: 100001,
      });
    });

    test("enforces the cumulative reference budget while resolving a duplicate default", async () => {
      const subset =
        "<!ENTITY x ' '><!ENTITY y '&x;&missing;'><!ATTLIST A v CDATA '&x;' v CDATA '&y;'>";
      await expectFailure(subset, "", 2, {
        resource: "entityExpansionLimit",
        limit: 2,
        observed: 3,
      });
      await expectFailure(subset, "", 3, {
        code: "XML_PARSE_ERROR",
        entityName: "missing",
      });
    });

    test("counts admitted but discarded document text before a nested overrun", async () => {
      const subset = `<!ENTITY x "${" ".repeat(40000)}"><!ENTITY z ""><!ENTITY e "<A>&x;&x;&z;</A>">`;
      await expectFailure(subset, "&x;&e;", 4, {
        resource: "maxTotalEntityCodeUnits",
        limit: 100000,
      });
    });

    test.each([
      ["<!ENTITY loop '&loop;'>", "&loop;", "loop", /recursively defined/u],
      [
        "<!ENTITY x ' '><!NOTATION n SYSTEM 'urn:n'><!ENTITY raw SYSTEM 'urn:raw' NDATA n>",
        "&x;&raw;",
        "raw",
        /unparsed/u,
      ],
      [
        "<!NOTATION n SYSTEM 'urn:n'><!ENTITY raw SYSTEM 'urn:raw' NDATA n><!ENTITY load '&raw;'>",
        "&load;",
        "raw",
        /unparsed/u,
      ],
    ])(
      "checks reference eligibility before charging an exhausted budget (%#)",
      async (subset, content, entityName, message) => {
        await expectFailure(subset, content, 1, {
          code: "XML_PARSE_ERROR",
          entityName,
          message: expect.stringMatching(message),
        });
      },
    );

    test.each([true, false])(
      "retains the mismatched span owner before the expansion limit with locations %s",
      async (locations) => {
        await expectFailure(
          "<!ENTITY x ' '><!ENTITY load '<A></Wrong>&x;'>",
          "&load;",
          1,
          {
            code: "XML_PARSE_ERROR",
            entityName: "load",
            parserMessage:
              "The XML closing tag does not match its open element",
          },
          locations,
        );
      },
    );

    test("resets DTD size once while retaining declaration expansion counts", async () => {
      const subset = `<!ENTITY x "${"x".repeat(40000)}">` + definition;
      for (const run of javaEntityLoads(format, subset, annotation, 3)) {
        const ontology = await run();
        expect([...ontology.getAnnotations()][0].value.lexicalForm.length).toBe(
          80000,
        );
      }
      await expectFailure(subset, annotation, 2, {
        resource: "entityExpansionLimit",
        observed: 3,
      });
      await expectFailure(
        `<!ENTITY x "${"x".repeat(60000)}">` + definition,
        "",
        3,
        { resource: "maxTotalEntityCodeUnits", limit: 100000 },
      );
    });
    test("charges discarded duplicate defaults before later references", async () => {
      await expectFailure("<!ENTITY x 'v'>" + definition + definition, "", 1, {
        resource: "entityExpansionLimit",
        observed: 2,
      });
      await expectFailure(definition + "<!ENTITY x 'v'>", "", 5, {
        code: "XML_PARSE_ERROR",
        entityName: "x",
      });
    });
    test.each(["<'/>", `' ${"p".repeat(1001)}='v'/>`])(
      "stops at a nested use before the next attribute fault (%#)",
      async (suffix) => {
        const value = suffix.startsWith("<") ? "" : "x";
        await expectFailure(
          `<!ENTITY e "${value}"><!ENTITY load "<A a='&e;${suffix}">`,
          "&load;",
          1,
          { resource: "entityExpansionLimit", limit: 1, observed: 2 },
        );
      },
    );
    test.each([true, false])(
      "retains the owner of an invalid prepared opening with locations %s",
      async (locations) => {
        await expectFailure(
          `<!ENTITY load "<A a='<'>">`,
          "&load;",
          10,
          {
            code: "XML_PARSE_ERROR",
            entityName: "load",
            parserMessage: "An attribute value cannot contain <",
          },
          locations,
        );
      },
    );
  },
);

test("replays only the admitted prefix when a cached replacement crosses the remaining budget", () => {
  const config = new OWLOntologyLoaderConfiguration({
    behaviorProfileId: "java-owlapi-5.5.1",
  }).setEntityExpansionLimit("3");
  const read = createXmlPreparation(config);
  const openings = [];
  expect(() => {
    for (const token of read(
      '<!DOCTYPE r [<!ENTITY x " "><!ENTITY item "<A/>&x;<B/>">]><r>&item;&item;</r>',
      true,
    ))
      if (token.kind === "open") openings.push(token.text);
  }).toThrow(
    expect.objectContaining({
      resource: "entityExpansionLimit",
      limit: 3,
      observed: 4,
    }),
  );
  expect(openings).toEqual(["<r>", "<A/>", "<B/>", "<A/>"]);
});

test("the Java RDF reader validates earlier property grammar before a terminal expansion refusal", async () => {
  const subset =
    "<!ENTITY x ' '><!ENTITY load '<r:Description><r:Description/>&x;</r:Description>'>";
  for (const run of javaEntityLoads(
    OWLDocumentFormats.RDF_XML,
    subset,
    "&load;",
    1,
  )) {
    const failure = await run().catch((error) => error);
    expect(failure.errors ?? [failure]).toContainEqual(
      expect.objectContaining({
        code: "OWL_SYNTAX_ERROR",
        parserMessage: expect.stringMatching(
          /Illegal property element name: Description/u,
        ),
      }),
    );
  }
  const reversed =
    "<!ENTITY x ' '><!ENTITY load '<r:Description>&x;<r:Description/></r:Description>'>";
  for (const run of javaEntityLoads(
    OWLDocumentFormats.RDF_XML,
    reversed,
    "&load;",
    1,
  )) {
    const failure = await run().catch((error) => error);
    expect(failure.errors ?? [failure]).toContainEqual(
      expect.objectContaining({
        resource: "entityExpansionLimit",
        limit: 1,
        observed: 2,
      }),
    );
  }
});

test("pending DTD accounting charges only the line endings that survive stripping", () => {
  const config = new OWLOntologyLoaderConfiguration({ maxExpandedXmlBytes: 2 });
  const read = createXmlPreparation(config);
  expect([...read("<!DOCTYPE r [<!-- ordinary catalog comment")]).toEqual([]);
  expect([...read("\r\n")]).toEqual([]);
  expect(() => [...read("\n")]).toThrow(
    expect.objectContaining({
      resource: "maxExpandedXmlBytes",
      limit: 2,
      observed: 3,
    }),
  );
  const complete = createXmlPreparation(
    new OWLOntologyLoaderConfiguration({ maxExpandedXmlBytes: 5 }),
  );
  expect(
    [
      ...complete(
        "<!DOCTYPE r [<!-- ordinary catalog comment\n -->]><r/>",
        true,
      ),
    ]
      .map(({ text }) => text)
      .join(""),
  ).toBe("\n<r/>");
});

test("pending DTD-open accounting excludes replaceable references and XML S", () => {
  const dtd = `<!DOCTYPE r [<!ATTLIST r keywords NMTOKENS #IMPLIED><!ENTITY gap '   '>]>`;
  const config = new OWLOntologyLoaderConfiguration({
    behaviorProfileId: "java-owlapi-5.5.1",
    maxExpandedXmlBytes: 6,
  });
  const read = createXmlPreparation(config);
  expect([...read(dtd + '<r keywords="     &gap;é')]).toEqual([]);
  expect(() => [...read("ééé")]).toThrow(
    expect.objectContaining({
      resource: "maxExpandedXmlBytes",
      limit: 6,
      observed: 8,
    }),
  );
  const output = '<r keywords="é"/>';
  const complete = createXmlPreparation(
    new OWLOntologyLoaderConfiguration({
      behaviorProfileId: "java-owlapi-5.5.1",
      maxExpandedXmlBytes: new TextEncoder().encode(output).length,
    }),
  );
  expect(
    [...complete(dtd + '<r keywords="        &gap;é       "/>', true)]
      .map(({ text }) => text)
      .join(""),
  ).toBe(output);
});

test.each(["<!DOCTYPE r [<!ENTITY a '", "<!DOCTYPE r [", "<!DOCTYPE r [<!--"])(
  "checks execution while scanning an unfinished DTD beginning with %s",
  (prefix) => {
    const stop = new Error("Stop DTD scan");
    const check = jest.fn(() => {
      throw stop;
    });
    const read = createXmlPreparation(new OWLOntologyLoaderConfiguration(), {
      check,
    });
    expect(() => [...read(prefix + " ".repeat(4097))]).toThrow(stop);
    expect(check).toHaveBeenCalledTimes(1);
  },
);

test.each([false, true])(
  "delivers scheduled cancellation at a pending DTD slice before another byte pull (provider=%s)",
  async (foreign) => {
    const controller = new AbortController();
    const stop = new Error("Stop catalogue");
    let time = 0;
    const clock = jest.spyOn(performance, "now").mockImplementation(() => time);
    let pulledAgain = false;
    try {
      const source = new StreamDocumentSource(function* () {
        time = 60;
        setImmediate(() => controller.abort(stop));
        yield new TextEncoder().encode("<!DOCTYPE r [<!-- catalogue");
        pulledAgain = true;
        yield new TextEncoder().encode(" -->]><r/>");
      });
      await expect(
        new RdfXmlSyntaxAdapter(
          foreign
            ? { loadImplementation: () => import("rdfxml-streaming-parser") }
            : undefined,
        ).parse(source, {
          signal: controller.signal,
          timeoutMs: 10_000,
        }),
      ).rejects.toBe(stop);
      expect(pulledAgain).toBe(false);
    } finally {
      clock.mockRestore();
    }
  },
);

test("the raw input budget still owns stripped DTD text other than its line endings", async () => {
  const first = "<!DOCTYPE r [<!-- catalogue";
  const second = " textiles -->]><r/>";
  const encoder = new TextEncoder();
  const source = new StreamDocumentSource(() => [
    encoder.encode(first),
    encoder.encode(second),
  ]);
  await expect(
    new RdfXmlSyntaxAdapter().parse(source, {
      maxInputBytes: first.length,
      maxExpandedXmlBytes: "<r/>".length,
    }),
  ).rejects.toMatchObject({
    resource: "maxInputBytes",
    limit: first.length,
    observed: first.length + second.length,
  });
});

test.each([
  ["RDF/XML", false],
  ["RDF/XML", true],
  ["OWL/XML", false],
])(
  "delivers scheduled cancellation during cumulative %s parameter declaration work in one input slice (comparison=%s)",
  async (format, foreign) => {
    const controller = new AbortController();
    const stop = new Error("Stop catalogue declarations");
    let time = 0;
    const clock = jest.spyOn(performance, "now").mockImplementation(() => time);
    const root = format === "RDF/XML" ? "r:RDF" : "Ontology";
    const parserFormat =
      format === "RDF/XML"
        ? OWLDocumentFormats.RDF_XML
        : OWLDocumentFormats.OWL_XML;
    const comment =
      "<!-- catalogue metadata, available for project readers -->";
    const text = `<!DOCTYPE ${root} [<!ENTITY % note "${comment}">${"%note;".repeat(18)}<!ENTITY later invalid>]><${root}/>`;
    try {
      const source = new StreamDocumentSource(
        function* () {
          time = 60;
          setImmediate(() => controller.abort(stop));
          yield new TextEncoder().encode(text);
        },
        { format: parserFormat },
      );
      const configuration = new OWLOntologyLoaderConfiguration({
        behaviorProfileId: "java-owlapi-5.5.1",
        signal: controller.signal,
        timeoutMs: 10_000,
      });
      const read =
        format === "RDF/XML"
          ? new RdfXmlSyntaxAdapter(
              foreign
                ? {
                    loadImplementation: () => import("rdfxml-streaming-parser"),
                  }
                : undefined,
            ).parse(source, configuration)
          : OWLManager.createOWLOntologyManager({
              behaviorProfileId: "java-owlapi-5.5.1",
            }).loadOntologyFromOntologyDocument(source, configuration);
      await expect(read).rejects.toBe(stop);
    } finally {
      clock.mockRestore();
    }
  },
);

test.each(["RDF/XML", "OWL/XML"])(
  "admits repeated %s parameter uses across a checkpoint with an exact output budget",
  async (format) => {
    const root = format === "RDF/XML" ? "r:RDF" : "Ontology";
    const document =
      format === "RDF/XML"
        ? '<r:RDF xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/>'
        : '<Ontology xmlns="http://www.w3.org/2002/07/owl#"/>';
    const comment =
      "<!-- catalogue metadata, available for project readers -->";
    const source = new StringDocumentSource(
      `<!DOCTYPE ${root} [<!ENTITY % note "${comment}">${"%note;".repeat(18)}]>${document}`,
    );
    const config = new OWLOntologyLoaderConfiguration({
      behaviorProfileId: "java-owlapi-5.5.1",
      maxExpandedXmlBytes: document.length,
    }).setEntityExpansionLimit("18");
    await expect(readXmlStream(format, source, config)).resolves.toBeDefined();
  },
);

test("the shared driver reports the authored entity and its prepared opening before a later decoder fault", () => {
  const config = new OWLOntologyLoaderConfiguration({ sourceLocations: true });
  const read = createXmlPreparation(config, { trackOrigins: true });
  const dtd = `<!DOCTYPE r [<!ENTITY item '<b/>'>]>`;
  const previous = [...read(dtd + "\r\n<r>&it")];
  expect(previous.at(-1)).toMatchObject({
    kind: "open",
    text: "<r>",
    authoredPosition: { line: 2, column: 1, offset: dtd.length + 2 },
    preparedPosition: { line: 2, column: 1, offset: 2 },
  });
  const cause = new Error("later terminal decoder fault");
  const terminal = read({ text: "em;", failure: { cause } });
  expect(terminal.next().value).toEqual({ kind: "textBoundary" });
  expect(terminal.next().value).toMatchObject({
    kind: "open",
    text: "<b/>",
    authoredPosition: { line: 2, column: 4, offset: dtd.length + 5 },
    preparedPosition: { line: 2, column: 4, offset: 5 },
  });
  expect(terminal.next().value).toEqual({ kind: "textBoundary" });
  expect(() => terminal.next()).toThrow(cause);
});

test.each([OWLDocumentFormats.RDF_XML, OWLDocumentFormats.OWL_XML])(
  "preserves referenced CR and character data separated by XML entity boundaries (%s)",
  async (format) => {
    const owl = "http://www.w3.org/2002/07/owl#";
    const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
    const label = "http://www.w3.org/2000/01/rdf-schema#label";
    const rdfXml = format === OWLDocumentFormats.RDF_XML;
    const root = rdfXml ? "r:RDF" : "Ontology";
    const text = `<!DOCTYPE ${root} [
      <!ENTITY note 'a\r\nb&#13;c'>
      <!ENTITY blank ''><!ENTITY end '>'><!ENTITY nested ']]&end;'>
    ]>`;
    const document = (value) =>
      text +
      (rdfXml
        ? `<r:RDF xmlns:r="${rdf}" xmlns:o="${owl}" xmlns:s="http://www.w3.org/2000/01/rdf-schema#"><o:Ontology r:about="urn:catalog"><s:label>${value}</s:label></o:Ontology></r:RDF>`
        : `<Ontology xmlns="${owl}" ontologyIRI="urn:catalog"><Annotation><AnnotationProperty IRI="${label}"/><Literal>${value}</Literal></Annotation></Ontology>`);
    const bytes = new TextEncoder().encode(
      document("&note;]]&blank;>&nested;"),
    );
    for (const source of [
      new StringDocumentSource(document("&note;]]&blank;>&nested;"), {
        format,
      }),
      new StreamDocumentSource(
        function* () {
          for (const byte of bytes) yield Uint8Array.of(byte);
        },
        { format },
      ),
    ]) {
      const loaded =
        await OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
          source,
        );
      expect([...loaded.getAnnotations()][0].value.lexicalForm).toBe(
        "a\nb\rc]]>]]>",
      );
    }
    const invalid =
      "<!DOCTYPE " +
      root +
      " [<!ENTITY ampStart '&#38;'><!ENTITY ampEnd 'amp;'>]>";
    await expect(
      OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
        new StringDocumentSource(
          invalid + document("&ampStart;&ampEnd;").slice(text.length),
          { format },
        ),
      ),
    ).rejects.toMatchObject({
      code: "XML_PARSE_ERROR",
      parserMessage: "Malformed reference",
    });
  },
);

test("the shared driver yields a real normalized attribute prefix and its terminal fault", () => {
  const config = new OWLOntologyLoaderConfiguration({
    behaviorProfileId: "java-owlapi-5.5.1",
    sourceLocations: true,
  });
  const read = createXmlPreparation(config, { trackOrigins: true });
  const doctype = "<!DOCTYPE r [<!ATTLIST r label CDATA #IMPLIED>]>";
  expect([...read(doctype)]).toEqual([]);
  const terminal = read('<r label="a\t&bad ');
  expect(terminal.next().value).toMatchObject({
    kind: "openPrefix",
    text: '<r label="a ',
    error: { code: "XML_PARSE_ERROR", parserMessage: "Malformed reference" },
    authoredPosition: {
      offset: doctype.length,
      line: 1,
      column: doctype.length + 1,
    },
    preparedPosition: { offset: 0, line: 1, column: 1 },
  });
  expect(() => terminal.next()).toThrow("The XML document is not well formed");
});

test.each(["RDF/XML", "OWL/XML"])(
  "cannot join an incomplete attribute reference across %s entities",
  async (format) => {
    const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
    const root = format === "RDF/XML" ? "r:RDF" : "Ontology";
    const body =
      format === "RDF/XML"
        ? `<r:RDF xmlns:r="${rdf}" xml:lang="&start;&end;"/>`
        : '<Ontology xmlns="http://www.w3.org/2002/07/owl#" xml:lang="&start;&end;"/>';
    const text = `<!DOCTYPE ${root} [<!ENTITY start '&#38;'><!ENTITY end 'amp;'>]>${body}`;
    await expect(
      readXmlStream(
        format,
        new StringDocumentSource(text),
        new OWLOntologyLoaderConfiguration(),
      ),
    ).rejects.toMatchObject({
      code: "XML_PARSE_ERROR",
      parserMessage: "Malformed reference",
    });
  },
);

test.each(["RDF/XML", "OWL/XML"])(
  "locates a %s PI target overrun in prepared coordinates after an entity",
  async (format) => {
    const root =
      format === "RDF/XML"
        ? '<r:RDF xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
        : '<Ontology xmlns="http://www.w3.org/2002/07/owl#">';
    const rootName = format === "RDF/XML" ? "r:RDF" : "Ontology";
    const note = "<!-- café 𐐀 -->";
    const doctype = `<!DOCTYPE ${rootName} [<!ENTITY note "${note}">]>`;
    const mark = "<?" + "p".repeat(1001) + "?>";
    const text = doctype + "\r\n" + root + "&note;" + mark + `</${rootName}>`;
    const bytes = new TextEncoder().encode(text);
    for (const sourceLocations of [true, false]) {
      for (const source of [
        new StringDocumentSource(text),
        new StreamDocumentSource(function* () {
          for (let cursor = 0; cursor < bytes.length; cursor += 7)
            yield bytes.subarray(cursor, cursor + 7);
        }),
      ]) {
        const config = new OWLOntologyLoaderConfiguration({
          behaviorProfileId: "java-owlapi-5.5.1",
          sourceLocations,
        });
        const error = await readXmlStream(format, source, config).catch(
          (cause) => cause,
        );
        expect(error).toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxXmlNameCodeUnits",
          limit: 1000,
          observed: 1001,
          ...(sourceLocations && {
            line: 2,
            column: root.length + note.length + 1003,
            offset: root.length + note.length + 1004,
          }),
        });
        if (!sourceLocations) expect(error).not.toHaveProperty("offset");
      }
    }
  },
);

test.each(["RDF/XML", "OWL/XML"])(
  "locates %s unfinished markup after stripping a one-line DTD",
  async (format) => {
    const root = format === "RDF/XML" ? "r:RDF" : "Ontology";
    const text = `<!DOCTYPE ${root} [<!ENTITY token 'catalog'>]><${root}`;
    const pieces = new TextEncoder().encode(text);
    for (const source of [
      new StringDocumentSource(text),
      new StreamDocumentSource(function* () {
        for (const byte of pieces) yield Uint8Array.of(byte);
      }),
    ]) {
      const config = new OWLOntologyLoaderConfiguration({
        sourceLocations: true,
      });
      await expect(readXmlStream(format, source, config)).rejects.toMatchObject(
        {
          code: "XML_PARSE_ERROR",
          offset: 0,
          line: 1,
          column: 1,
        },
      );
    }
  },
);

test.each([
  [
    "rdf:RDF",
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/>',
    "RDF/XML",
  ],
  ["Ontology", '<Ontology xmlns="http://www.w3.org/2002/07/owl#"/>', "OWL/XML"],
])(
  "restricts %s parameter-prepared document references to element content",
  async (root, document, format) => {
    const doctype = `<!DOCTYPE ${root} [<!ENTITY whitespace ' '>]>\n`;
    const valid = doctype + document.replace("/>", `>&whitespace;</${root}>`);
    const invalid = doctype + "&whitespace;" + document;
    const source = (text, split) =>
      split
        ? new StreamDocumentSource(function* () {
            for (const byte of new TextEncoder().encode(text))
              yield Uint8Array.of(byte);
          })
        : new StringDocumentSource(text);
    const config = new OWLOntologyLoaderConfiguration({
      sourceLocations: true,
    });
    for (const split of [false, true]) {
      await expect(
        readXmlStream(format, source(valid, split), config),
      ).resolves.toBeDefined();
      await expect(
        readXmlStream(format, source(invalid, split), config),
      ).rejects.toMatchObject({
        code: "XML_PARSE_ERROR",
        message:
          "An XML entity reference must occur inside the document element",
        line: 2,
        column: 1,
      });
    }
  },
);

test.each(["\u00A0", "\uFEFF"])(
  "limits OWL/XML inter-element whitespace by profile (%j)",
  async (space) => {
    const format = OWLDocumentFormats.OWL_XML;
    const text = `<Ontology xmlns="http://www.w3.org/2002/07/owl#">${space}<Declaration><Class IRI="urn:example:Class"/></Declaration></Ontology>`;
    const source = () => new StringDocumentSource(text, { format });
    await expect(
      OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
        source(),
      ),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/Unexpected character data/u),
    });
    const java = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    await expect(
      java.loadOntologyFromOntologyDocument(source()),
    ).resolves.toBeDefined();
  },
);

test.each([
  [
    "rdf:RDF",
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/>',
    "RDF/XML",
  ],
  ["Ontology", '<Ontology xmlns="http://www.w3.org/2002/07/owl#"/>', "OWL/XML"],
])(
  "loads %s with internal-subset delimiters inside comments and PIs",
  async (root, document, format) => {
    const text = `<!DOCTYPE ${root} [<!-- ]> [ ' " café --><?probe ]> [ ' "?>]>${document}`;
    const bytes = new TextEncoder().encode(text);
    const limit = new OWLOntologyLoaderConfiguration({
      maxExpandedXmlBytes: document.length,
    });
    const split = new StreamDocumentSource(function* () {
      for (const byte of bytes) yield Uint8Array.of(byte);
    });
    await expect(
      readXmlStream(format, new StringDocumentSource(text), limit),
    ).resolves.toBeDefined();
    await expect(readXmlStream(format, split, limit)).resolves.toBeDefined();
  },
);

test.each([
  [
    "rdf:RDF",
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/>',
    OWLDocumentFormats.RDF_XML,
  ],
  [
    "Ontology",
    '<Ontology xmlns="http://www.w3.org/2002/07/owl#"/>',
    OWLDocumentFormats.OWL_XML,
  ],
])(
  "loads %s at the exact parameter expansion count from strings and split streams",
  async (root, document, format) => {
    const text = `<!DOCTYPE ${root} [<!ENTITY % note '<!-- café -->'>%note;%note;]>${document}`;
    const bytes = new TextEncoder().encode(text);
    const configuration = new OWLOntologyLoaderConfiguration({
      behaviorProfileId: "java-owlapi-5.5.1",
      maxExpandedXmlBytes: document.length,
    });
    for (const source of [
      () => new StringDocumentSource(text, { format }),
      () =>
        new StreamDocumentSource(
          function* () {
            for (const byte of bytes) yield Uint8Array.of(byte);
          },
          { format },
        ),
    ]) {
      // Choose the XML parser explicitly so Java's parser fallback cannot consume
      // the same document after the selected parser refuses the configured limit.
      const read =
        format === OWLDocumentFormats.RDF_XML
          ? (limits) => readXmlStream("RDF/XML", source(), limits)
          : (limits) => readXmlStream("OWL/XML", source(), limits);
      await expect(
        read(configuration.setEntityExpansionLimit("2")),
      ).resolves.toBeDefined();
      await expect(
        read(configuration.setEntityExpansionLimit("1")),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "entityExpansionLimit",
        limit: 1,
        observed: 2,
      });
    }
  },
);

test.each(
  ["RDF/XML", "OWL/XML"].flatMap((format) =>
    [undefined, "java-owlapi-5.5.1"].flatMap((profile) =>
      [true, false].map((failing) => [format, profile, failing]),
    ),
  ),
)(
  "reports an incomplete %s attribute before another producer pull, profile=%s, failure=%s",
  async (format, behaviorProfileId, failing) => {
    const isRdf = format === "RDF/XML";
    const opening = isRdf
      ? '<r:RDF xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#"'
      : '<Ontology xmlns="http://www.w3.org/2002/07/owl#"';
    const prefix = opening + ' a="&bad ';
    let pulledAgain = false;
    const source = new StreamDocumentSource(function* () {
      yield new TextEncoder().encode(prefix);
      pulledAgain = true;
      if (failing) throw new Error("Later source failure");
    });
    const configuration = new OWLOntologyLoaderConfiguration({
      ...(behaviorProfileId && { behaviorProfileId }),
      sourceLocations: true,
    });
    const result = readXmlStream(format, source, configuration);
    const offset = prefix.indexOf("&bad");
    await expect(result).rejects.toMatchObject({
      code: "XML_PARSE_ERROR",
      parserMessage: "Malformed reference",
      line: 1,
      column: offset + 1,
      offset,
    });
    expect(pulledAgain).toBe(false);
  },
);

test.each([
  {
    name: "complete tag with a later built-in",
    pieces: ['<!DOCTYPE r []><r a="&bad " b="&amp;"/>'],
    reads: 1,
  },
  {
    name: "split tag with a later built-in",
    pieces: ['<!DOCTYPE r []><r a="&bad ', '" b="&amp;"/>'],
    reads: 1,
  },
  {
    name: "exact byte cap before a reference",
    pieces: ['<r a="&bad ', '"/>'],
    reads: 1,
    maxExpandedXmlBytes: 6,
  },
  {
    name: "exact byte cap across a reference split",
    pieces: ['<r a="&bad', " ", '"/>'],
    reads: 2,
    maxExpandedXmlBytes: 6,
  },
  {
    name: "malformed hexadecimal reference",
    pieces: ['<r a="&#xZ;'],
    reads: 1,
  },
  {
    name: "split malformed hexadecimal reference",
    pieces: ['<r a="&#x', "Z;"],
    reads: 2,
  },
  {
    name: "earlier literal less-than in the same chunk",
    pieces: ['<r a="ok<q&bad '],
    reads: 1,
    offset: 8,
    parserMessage: "An attribute value cannot contain <",
  },
  {
    name: "earlier literal less-than before a later chunk",
    pieces: ['<r a="ok<', "q&bad "],
    reads: 1,
    offset: 8,
    parserMessage: "An attribute value cannot contain <",
  },
])(
  "reports the earlier XML fault for $name",
  async ({
    pieces,
    reads,
    maxExpandedXmlBytes,
    offset = 6,
    parserMessage = "Malformed reference",
  }) => {
    for (const format of ["RDF/XML", "OWL/XML"]) {
      for (const behaviorProfileId of [undefined, "java-owlapi-5.5.1"]) {
        let nextCalls = 0;
        const source = new StreamDocumentSource(function* () {
          const encoder = new TextEncoder();
          for (const piece of pieces) {
            nextCalls++;
            yield encoder.encode(piece);
          }
          nextCalls++;
          throw new Error("Later source failure");
        });
        const config = new OWLOntologyLoaderConfiguration({
          ...(behaviorProfileId && { behaviorProfileId }),
          ...(maxExpandedXmlBytes !== undefined && { maxExpandedXmlBytes }),
          sourceLocations: true,
        });
        await expect(
          readXmlStream(format, source, config),
        ).rejects.toMatchObject({
          code: "XML_PARSE_ERROR",
          parserMessage,
          line: 1,
          column: offset + 1,
          offset,
        });
        expect(nextCalls).toBe(reads);
      }
    }
  },
);

test.each([
  ["RDF/XML", "r:RDF", 'xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#"'],
  ["OWL/XML", "Ontology", 'xmlns="http://www.w3.org/2002/07/owl#"'],
])(
  "retains preceding DTD expansion and faults on a bounded %s tag",
  async (format, root, namespace) => {
    const doctype = `<!DOCTYPE ${root} [<!ENTITY earlier "é😀 long"><!ATTLIST ${root} b CDATA #IMPLIED>]>`;
    const opening = `<${root} ${namespace} a="&earlier;"`;
    const preparedOpening = opening.replace("&earlier;", "é😀 long");
    const encoder = new TextEncoder();
    const prefix = doctype + "\r\n" + opening;
    const preparedPrefix = "\r\n" + preparedOpening + ' b="';
    const observed = encoder.encode(preparedPrefix).length;
    for (const [part, options, expected] of [
      [
        ' b="&bad ',
        {},
        {
          code: "XML_PARSE_ERROR",
          parserMessage: "Malformed reference",
          line: 2,
          column: preparedPrefix.length - 1,
          offset: preparedPrefix.length,
        },
      ],
      [
        ' a="duplicate" b="&bad ',
        {},
        {
          code: "XML_PARSE_ERROR",
          parserMessage: "Duplicate attribute: a",
        },
      ],
      [
        ' b="&bad ',
        { maxExpandedXmlBytes: observed - 1 },
        {
          resource: "maxExpandedXmlBytes",
          limit: observed - 1,
          observed,
        },
      ],
    ]) {
      let pulledAgain = false;
      const source = new StreamDocumentSource(function* () {
        yield encoder.encode(prefix + part.slice(0, -2));
        yield encoder.encode(part.slice(-2));
        pulledAgain = true;
        throw new Error("Later source failure");
      });
      const config = new OWLOntologyLoaderConfiguration({
        behaviorProfileId: "java-owlapi-5.5.1",
        sourceLocations: true,
        ...options,
      });
      await expect(readXmlStream(format, source, config)).rejects.toMatchObject(
        expected,
      );
      expect(pulledAgain).toBe(false);
    }
  },
);

test.each(
  [
    {
      name: "an undeclared name",
      pieces: ['<r a="&miss', 'ing;"/>'],
      limit: 9,
      observed: 15,
      owl: {
        code: "XML_PARSE_ERROR",
        message: "The XML entity missing is not declared",
        entityName: "missing",
        offset: 6,
      },
    },
    {
      name: "a built-in after a duplicate attribute",
      pieces: ['<r a="1" a="&am', 'p;"/>'],
      limit: 13,
      xml: { code: "XML_PARSE_ERROR", parserMessage: "Duplicate attribute: a" },
    },
    {
      name: "a numeric reference after a duplicate attribute",
      pieces: ['<r a="1" a="&#3', '2;"/>'],
      limit: 13,
      xml: { code: "XML_PARSE_ERROR", parserMessage: "Duplicate attribute: a" },
    },
    {
      name: "a numeric overflow before its semicolon",
      pieces: ['<r a="&#x110000', ';"/>'],
      xml: {
        code: "XML_PARSE_ERROR",
        parserMessage: "Invalid character reference: &#x110000",
        offset: 6,
      },
    },
  ].flatMap((scenario) =>
    ["RDF/XML", "OWL/XML"].map((format) => ({ ...scenario, format })),
  ),
)(
  "preserves the first $format fault for $name in whole and split XML",
  async ({ pieces, limit, observed, owl, xml, format }) => {
    const encoder = new TextEncoder();
    const expected =
      xml ??
      (format === "OWL/XML"
        ? owl
        : {
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxExpandedXmlBytes",
            limit,
            observed,
          });
    for (const behaviorProfileId of ["normative-v1", "java-owlapi-5.5.1"]) {
      for (const source of [
        new StringDocumentSource(pieces.join("")),
        new StreamDocumentSource(() =>
          pieces.map((piece) => encoder.encode(piece)),
        ),
      ]) {
        const config = new OWLOntologyLoaderConfiguration({
          behaviorProfileId,
          ...(limit === undefined ? {} : { maxExpandedXmlBytes: limit }),
          sourceLocations: true,
        });
        await expect(
          readXmlStream(format, source, config),
        ).rejects.toMatchObject(expected);
      }
    }
  },
);

test("XML policy retains the selected identity when a configuration overrides its public getter", async () => {
  class MisreportedConfiguration extends OWLOntologyLoaderConfiguration {
    getBehaviorProfileId() {
      return "java-owlapi-5.5.1";
    }
  }
  const manager = OWLManager.createOWLOntologyManager();
  await expect(
    manager.loadOntologyFromOntologyDocument(
      new StringDocumentSource(
        '<!DOCTYPE Ontology [<!ENTITY a SYSTEM "file:///never-read">]><Ontology xmlns="http://www.w3.org/2002/07/owl#"/>',
        { format: OWLDocumentFormats.OWL_XML },
      ),
      new MisreportedConfiguration(),
    ),
  ).rejects.toThrow(/External XML/);
});

const load = (
  subset,
  content,
  expansionLimit = "100000000",
  behaviorProfileId = "java-owlapi-5.5.1",
  literalAttributes = "",
) => {
  const manager = OWLManager.createOWLOntologyManager({ behaviorProfileId });
  const configuration = manager
    .getOntologyLoaderConfiguration()
    .setEntityExpansionLimit(expansionLimit);
  return manager.loadOntologyFromOntologyDocument(
    new StringDocumentSource(
      xmlProviderDocument(subset, content, literalAttributes),
      { format: OWLDocumentFormats.OWL_XML },
    ),
    configuration,
  );
};

test.each([
  ["0", true],
  ["1", false],
  ["2", true],
  ["-1", true],
  ["bad", false],
])(
  "Java entity expansion limit %s is applied at the XML consumer",
  async (limit, succeeds) => {
    const result = load("<!ENTITY a 'x'>", "&a;&a;", limit);
    if (succeeds)
      expect([...(await result).getAnnotations()][0].value.lexicalForm).toBe(
        "xx",
      );
    else await expect(result).rejects.toThrow();
  },
);

test("Java ignores external declarations and does not retrieve referenced external entities", async () => {
  expect(
    [
      ...(
        await load("<!ENTITY a SYSTEM 'file:///never-read'>", "x")
      ).getAnnotations(),
    ][0].value.lexicalForm,
  ).toBe("x");
  expect(
    [
      ...(
        await load("<!ENTITY a SYSTEM 'http://127.0.0.1:9/never-read'>", "&a;")
      ).getAnnotations(),
    ][0].value.lexicalForm,
  ).toBe("");
  await expect(
    load(
      "<!ENTITY a SYSTEM 'file:///never-read'>",
      "x",
      "100000000",
      "normative-v1",
    ),
  ).rejects.toThrow(/External XML/);
});

test("Java resolves cycles only when referenced, and counts nested expansions", async () => {
  await expect(load("<!ENTITY a '&a;'>", "x")).resolves.toBeDefined();
  await expect(load("<!ENTITY a '&a;'>", "&a;")).rejects.toThrow();
  await expect(
    load("<!ENTITY a 'x'><!ENTITY b '&a;&a;'>", "&b;", "2"),
  ).rejects.toThrow();
  expect(
    [
      ...(
        await load("<!ENTITY a 'x'><!ENTITY b '&a;&a;'>", "&b;", "3")
      ).getAnnotations(),
    ][0].value.lexicalForm,
  ).toBe("xx");
});

test("Java provider general and total entity size limits use UTF-16 code units", async () => {
  await expect(
    load(`<!ENTITY a '${"x".repeat(100000)}'>`, "x", "0"),
  ).resolves.toBeDefined();
  await expect(
    load(`<!ENTITY a '${"x".repeat(100001)}'>`, "x", "0"),
  ).rejects.toThrow();
  await expect(
    load(
      `<!ENTITY a '${"x".repeat(60000)}'><!ENTITY b '${"x".repeat(60000)}'>`,
      "x",
      "0",
    ),
  ).rejects.toThrow();
  await expect(
    load(`<!ENTITY a '${"x".repeat(60000)}'>`, "&a;", "0"),
  ).resolves.toBeDefined();
  await expect(
    load(`<!ENTITY a '${"x".repeat(60000)}'>`, "&a;&a;", "0"),
  ).rejects.toThrow();
});

test("Java keeps the first entity declaration and expands internal parameter declarations", async () => {
  expect(
    [
      ...(
        await load("<!ENTITY a 'first'><!ENTITY a 'second'>", "&a;")
      ).getAnnotations(),
    ][0].value.lexicalForm,
  ).toBe("first");
  expect(
    [
      ...(
        await load(
          `<!ENTITY % definitions "<!ENTITY a 'value'>">%definitions;`,
          "&a;",
        )
      ).getAnnotations(),
    ][0].value.lexicalForm,
  ).toBe("value");
  await expect(
    load(`<!ENTITY % a '${"x".repeat(15000)}'>`, "x", "0"),
  ).resolves.toBeDefined();
  await expect(
    load(`<!ENTITY % a '${"x".repeat(15001)}'>`, "x", "0"),
  ).rejects.toThrow();
});

test.each([199, 200, 201])(
  "Java XML provider applies its %i-attribute boundary",
  async (count) => {
    const attributes = Array.from(
      { length: count },
      (_, index) => `a${index}="v"`,
    ).join(" ");
    const result = load("", "y", "0", "java-owlapi-5.5.1", attributes);
    if (count <= 200) await expect(result).resolves.toBeDefined();
    else await expect(result).rejects.toThrow();
  },
);

test.each([1000, 1001])(
  "Java XML provider applies its %i-code-unit name boundary",
  async (count) => {
    const result = load(
      "",
      "y",
      "0",
      "java-owlapi-5.5.1",
      `${"a".repeat(count)}="v"`,
    );
    if (count <= 1000) await expect(result).resolves.toBeDefined();
    else await expect(result).rejects.toThrow();
  },
);

test("Java admits nonvalidating element declarations", async () => {
  await expect(load("<!ELEMENT Ontology ANY>", "x")).resolves.toBeDefined();
});

// Expected outcomes are independently captured by ObserveXmlContracts.java on
// the released provider. Nonvalidating parsing still checks declaration syntax.
test.each([
  ["notation-system", "<!NOTATION image SYSTEM 'urn:image'>", "x", true],
  ["notation-public", "<!NOTATION image PUBLIC 'Image Format'>", "x", true],
  ["notation-invalid", "<!NOTATION image bogus>", "x", false],
  [
    "unparsed-unused",
    "<!NOTATION image SYSTEM 'urn:image'><!ENTITY a SYSTEM 'file:///never-read' NDATA image>",
    "x",
    true,
  ],
  [
    "unparsed-used",
    "<!NOTATION image SYSTEM 'urn:image'><!ENTITY a SYSTEM 'file:///never-read' NDATA image>",
    "&a;",
    false,
  ],
  [
    "element-sequence",
    "<!ELEMENT Ontology ((Annotation|Class)+,Import?)>",
    "x",
    true,
  ],
  ["element-pcdata", "<!ELEMENT Ontology (#PCDATA)>", "x", true],
  ["element-mixed", "<!ELEMENT Ontology (#PCDATA|Annotation)*>", "x", true],
  ["element-empty-choice", "<!ELEMENT Ontology ()>", "x", false],
  ["element-trailing-choice", "<!ELEMENT Ontology (Annotation|)>", "x", false],
  [
    "element-mixed-separators",
    "<!ELEMENT Ontology (Annotation,Class|Import)>",
    "x",
    false,
  ],
  [
    "element-missing-star",
    "<!ELEMENT Ontology (#PCDATA|Annotation)>",
    "x",
    false,
  ],
  ["dtd-bad-comment", "<!-- bad -- comment -->", "x", false],
  [
    "dtd-notation-attribute",
    "<!ATTLIST Literal marker NOTATION (image|text) #IMPLIED>",
    "x",
    true,
  ],
  [
    "unparsed-without-notation",
    "<!ENTITY a SYSTEM 'file:///never-read' NDATA image>",
    "&a;",
    false,
  ],
])("Java DTD syntax: %s", async (_id, declaration, content, succeeds) => {
  const result = load(declaration, content);
  if (succeeds)
    expect([...(await result).getAnnotations()][0].value.lexicalForm).toBe("x");
  else await expect(result).rejects.toThrow();
});

test("Java applies DTD attribute defaults and token normalization without validating fixed values", async () => {
  for (const [declaration, attributes, language] of [
    ["xml:lang CDATA 'en'", "", "en"],
    ["xml:lang CDATA 'en'", "xml:lang='de'", "de"],
    ["xml:lang NMTOKENS '  en  '", "", "en"],
    ["xml:lang CDATA #FIXED 'en'", "xml:lang='de'", "de"],
  ]) {
    const ontology = await load(
      `<!ATTLIST Literal ${declaration}>`,
      "x",
      "0",
      "java-owlapi-5.5.1",
      attributes,
    );
    expect([...ontology.getAnnotations()][0].value.language).toBe(language);
  }
});

test("Java validates external declaration syntax and forbids external entities in attributes", async () => {
  await expect(load("<!ENTITY a SYSTEM bogus>", "x", "0")).rejects.toThrow();
  await expect(
    load(
      "<!ENTITY a SYSTEM 'file:///never-read'>",
      "x",
      "0",
      "java-owlapi-5.5.1",
      "xml:lang='&a;'",
    ),
  ).rejects.toThrow();
});

test("Java expands parameter character references and measures XML name parts separately", async () => {
  const ontology = await load(
    `<!ENTITY % definitions "&#60;!ENTITY a 'value'>">%definitions;`,
    "&a;",
    "0",
  );
  expect([...ontology.getAnnotations()][0].value.lexicalForm).toBe("value");
  await expect(
    load(
      "",
      "x",
      "0",
      "java-owlapi-5.5.1",
      `xmlns:p='urn:xml:p' p:${"a".repeat(1000)}='v'`,
    ),
  ).resolves.toBeDefined();
});
