import { jest } from "@jest/globals";
import { detectOwlXml } from "../owlxml/descriptor.js";
import { StringDocumentSource } from "../../../io/stringDocumentSource.js";
import {
  createXmlEntityPreparation,
  prepareMalformedXmlOpen,
  prepareXml,
} from "./xmlEntityPolicy.js";
import { ResourceLimitError } from "../../../io/errors.js";
import { OWLOntologyLoaderConfiguration } from "../../../model/owlOntologyLoaderConfiguration.js";
import { XmlPosition } from "./xmlDiagnostics.js";
import { createXmlPreparation } from "./xmlPreparation.js";
import { readPreparedXml, XmlEventReader } from "./xmlEventReader.js";
import {
  dtdAttributeOutput,
  readAttributeListDeclaration,
} from "./xmlDtdAttributes.js";

describe("XML entity preparation boundaries", () => {
  const javaDtd = () =>
    new OWLOntologyLoaderConfiguration({
      behaviorProfileId: "java-owlapi-5.5.1",
    });

  it("uses the prepared cursor once for plain DTD text and still tracks entity placement", () => {
    const advance = jest.spyOn(XmlPosition.prototype, "advance");
    const read = createXmlPreparation(javaDtd());
    const dtd = '<!DOCTYPE r [<!ENTITY x "ok">]>';
    try {
      const tokens = [...read(dtd + "<r><c/>plain"), ...read("&x;</r>")];
      expect(tokens.map((t) => t.text).join("")).toBe("<r><c/>plainok</r>");
      expect(
        advance.mock.calls.filter(([text]) => text === "plain"),
      ).toHaveLength(1);
      expect(() => [...read("&x;", true)]).toThrow(
        /inside the document element/u,
      );
    } finally {
      advance.mockRestore();
    }
  });

  it("retains DTD attribute normalization, defaults and split references on ordinary tags", () => {
    const read = createXmlPreparation(javaDtd());
    const dtd =
      '<!DOCTYPE r [<!ENTITY x "ok"><!ATTLIST c value CDATA "&x;" tags NMTOKENS #IMPLIED>]>';
    const text = dtd + '<r><c tags=" a  b "/><c value="&x;"/>&x;</r>';
    const tokens = [...text]
      .flatMap((c) => [...read(c)])
      .concat([...read("", true)]);
    expect(tokens.map((t) => t.text).join("")).toBe(
      '<r><c tags="a b" value="ok"/><c value="ok"/>ok</r>',
    );
  });

  it("charges unchanged UTF-8 bytes before the next entity on a DTD stream", () => {
    const read = createXmlPreparation(
      new OWLOntologyLoaderConfiguration({
        behaviorProfileId: "java-owlapi-5.5.1",
        maxExpandedXmlBytes: 4,
      }),
    );
    expect(() => [...read("<!DOCTYPE r []><r>é&missing;</r>", true)]).toThrow(
      expect.objectContaining({
        resource: "maxExpandedXmlBytes",
        limit: 4,
        observed: 5,
      }),
    );
  });

  it("keeps authored and prepared tag origins distinct across a split DTD stream", () => {
    const dtd = '<!DOCTYPE r [<!ENTITY x "expanded">]>';
    const read = createXmlPreparation(javaDtd(), { trackOrigins: true });
    const before = dtd + "<r>plain&x;";
    const tokens = [...read(before + "<ch"), ...read("ild/></r>", true)];
    expect(tokens.find((token) => token.text === "<child/>")).toMatchObject({
      authoredPosition: { offset: before.length },
      preparedPosition: { offset: "<r>plainexpanded".length },
    });
  });

  it("checks configured name limits before a later malformed prolog comment", () => {
    const text = `<?${"p".repeat(1001)}?><!-- wrong -- comment --><!DOCTYPE r []><r/>`;
    expect(() => prepareXml(text, javaDtd())).toThrow(
      expect.objectContaining({
        resource: "maxXmlNameCodeUnits",
        limit: 1000,
        observed: 1001,
      }),
    );
  });
  it.each(["<!--" + "a".repeat(44) + "-->", "<!--éé-->", ""])(
    "checks prepared bytes before a later PI overrun after %j",
    (prefix) => {
      const text = `${prefix}<?${"p".repeat(1001)}?><!DOCTYPE Ontology [<!ENTITY ns "http://www.w3.org/2002/07/owl#">]><Ontology xmlns="&ns;"/>`;
      const config = new OWLOntologyLoaderConfiguration({
        behaviorProfileId: "java-owlapi-5.5.1",
        maxExpandedXmlBytes: 19,
      });
      for (const run of [
        () => prepareXml(text, config),
        () => detectOwlXml(new StringDocumentSource(text), config),
      ])
        expect(run).toThrow(
          expect.objectContaining({
            resource: "maxExpandedXmlBytes",
            limit: 19,
          }),
        );
    },
  );
  it("applies declaration character references before parsing replacement text", () => {
    const text = `<!DOCTYPE r [
      <!ENTITY label 'catalog'>
      <!ENTITY lookup '&#38;label;'>
      <!ENTITY fragment "&#60;b>&lookup;</b>">
    ]><r>&fragment;</r>`;
    expect(prepareXml(text)).toBe("\n\n\n\n<r><b>catalog</b></r>");
  });

  it("ignores replacement references in comments, CDATA and processing instructions", () => {
    const content = "<!-- &unused; --><![CDATA[&unused;]]><?note &unused;?>";
    expect(
      prepareXml(`<!DOCTYPE r [<!ENTITY note "${content}">]><r>&note;</r>`),
    ).toBe(`<r>${content}</r>`);
  });

  it("preserves attribute quote and whitespace semantics inside entity replacement markup", () => {
    const text = `<!DOCTYPE r [<!ENTITY label 'a"&#x9;b'><!ENTITY element '<child title="&label;"/>'>]><r>&element;</r>`;
    const seen = [];
    readPreparedXml(prepareXml(text), {
      open(element) {
        if (element.local === "child") seen.push(element.attributes[0].value);
      },
    });
    expect(seen).toEqual(['a" b']);
  });

  it.each([
    ["<r>&start;&end;</r>", "balanced content"],
    ["<r>&joined;</r>", "balanced content"],
    ["<r title='&start;'/>", "contains markup"],
    ["&space;<r/>", "inside the document element"],
    ["<r/>&space;", "inside the document element"],
  ])("rejects entity boundaries in %s", (document, message) => {
    const doctype = `<!DOCTYPE r [<!ENTITY start '<part>'><!ENTITY end '</part>'><!ENTITY joined '&start;&end;'><!ENTITY space ' '>]>`;
    expect(() => prepareXml(doctype + document)).toThrow(message);
  });

  it("does not allow a declaration to move across a removed DOCTYPE", () => {
    expect(() =>
      prepareXml('<!DOCTYPE r []><?xml version="1.0"?><r/>'),
    ).toThrow("The XML declaration must start the document");
    const text = `<!DOCTYPE r [<!ENTITY header '<?xml version="1.0"?>'>]><r>&header;</r>`;
    expect(() => prepareXml(text)).toThrow("balanced content");
  });

  it("normalizes one CRLF across the CDATA normalization window", () => {
    const prefix = "a".repeat(4095);
    const output = [];
    dtdAttributeOutput({ isTokenized: false }, (part) =>
      output.push(part),
    ).write(prefix + "\r\n" + "b");
    expect(output.join("")).toBe(prefix + " b");
  });

  it("collapses decimal and hex numeric space but preserves direct control references", () => {
    const text = `<!DOCTYPE r [<!ATTLIST r words NMTOKENS #IMPLIED>]><r words="a&#00032;&#x00020;b&#x9;&#10;&#13;c"/>`;
    const config = new OWLOntologyLoaderConfiguration({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    expect(prepareXml(text, config)).toBe('<r words="a b&#x9;&#10;&#13;c"/>');
    const error = captureFailure(() =>
      readPreparedXml(
        prepareXml(text.replace("&#x00020;", "&#X00020;"), config),
      ),
    );
    expect(error).toMatchObject({
      code: "XML_PARSE_ERROR",
      parserMessage: expect.stringMatching(/reference/iu),
    });
  });

  it("admits 256 configured declarations and refuses the 257th external declaration", () => {
    const make = (size) =>
      "<!DOCTYPE r [" +
      Array.from(
        { length: size - 1 },
        (_, index) => `<!ENTITY label${index} 'catalog'>`,
      ).join("") +
      "<!ENTITY media SYSTEM 'urn:sample:asset'>]><r/>";
    const config = new OWLOntologyLoaderConfiguration({
      behaviorProfileId: "java-owlapi-5.5.1",
      maxEntityDeclarations: 256,
    });
    expect(prepareXml(make(256), config)).toBe("<r/>");
    expect(() => prepareXml(make(257), config)).toThrow(
      expect.objectContaining({
        resource: "maxEntityDeclarations",
        limit: 256,
        observed: 257,
      }),
    );
  });

  it("reports an earlier declaration fault before an invalid character in a later comment", () => {
    const text = '<!DOCTYPE r [<!ENTITY * "catalog"><!--\u000B-->]><r/>';
    expect(() => prepareXml(text, javaDtd())).toThrow(
      "The internal XML entity declaration is malformed",
    );
  });

  it.each([true, false])(
    "uses authored positions for invalid DTD characters with sourceLocations=%s",
    (sourceLocations) => {
      const text = "<?reader catalog?>\r\n<!DOCTYPE r [<!--\u000B-->]><r/>";
      const failure = captureFailure(() =>
        prepareXml(
          text,
          new OWLOntologyLoaderConfiguration({
            behaviorProfileId: "java-owlapi-5.5.1",
            sourceLocations,
          }),
        ),
      );
      expect(failure).toMatchObject({ code: "XML_PARSE_ERROR" });
      if (sourceLocations) {
        expect(failure).toMatchObject({
          offset: text.indexOf("\u000B"),
          line: 2,
          column: "<!DOCTYPE r [<!--".length + 1,
        });
      } else {
        for (const field of ["offset", "line", "column"])
          expect(failure).not.toHaveProperty(field);
      }
    },
  );

  it("admits declaration size limits before considering later reference syntax", () => {
    const name = "e".repeat(1001);
    const named = `<!DOCTYPE r [<!ENTITY ${name} "&unfinished">]><r/>`;
    expect(() => prepareXml(named, javaDtd())).toThrow(
      expect.objectContaining({
        resource: "maxXmlNameCodeUnits",
        limit: 1000,
        observed: 1001,
      }),
    );
    const content = "catalog &unfinished";
    const sized = `<!DOCTYPE r [<!ENTITY e "${content}">]><r/>`;
    expect(() => prepareXml(sized, { maxEntityReplacementLength: 8 })).toThrow(
      expect.objectContaining({
        resource: "maxEntityReplacementLength",
        limit: 8,
        observed: content.length,
      }),
    );
  });

  it("ignores real comment and PI delimiters while locating the internal subset", () => {
    const text = `<!DOCTYPE r [<!-- ]> [ ' " --><?probe ]> [ ' "?><!ENTITY label "catalog">]><r>&label;</r>`;
    expect(prepareXml(text, javaDtd())).toBe("<r>catalog</r>");
  });

  it.each([
    ["<!DOCTYPEr>", /DOCTYPE keyword.*whitespace/u],
    ["<!DOCTYPE\u00A0r>", /DOCTYPE keyword.*whitespace/u],
    ["<!DOCTYPE r [<?XmL?>]>", /instruction target/u],
    ["<!DOCTYPE r [<?probe:part data?>]>", /instruction target/u],
    ["<!DOCTYPE r [<?probe'body'?>]>", /instruction target/u],
    ["<!DOCTYPE r [<!-- \u000B -->]>", /invalid XML character/u],
    [
      "<!DOCTYPE r [<!ENTITY label '&#xB;'>]>",
      /character reference is invalid/u,
    ],
    [
      "<!DOCTYPE r [<!ATTLIST r label CDATA '&#xB;'>]>",
      /character reference is invalid/u,
    ],
    [
      "<!DOCTYPE r [<!NOTATION image SYSTEM 'urn:sample:media'><!ENTITY art SYSTEM 'urn:sample:asset'NDATA image>]>",
      /external XML entity declaration is malformed/u,
    ],
  ])("rejects malformed declaration syntax in %j", (doctype, error) => {
    expect(() => prepareXml(doctype + "<r/>", javaDtd())).toThrow(error);
  });

  it("keeps the documented Java entity name and adjacent attribute behavior", () => {
    const attributes = "<!ATTLIST r a CDATA 'a'b CDATA 'b'>";
    expect(() => readAttributeListDeclaration(attributes, new Map())).toThrow(
      "XML attribute definitions must be separated by whitespace",
    );
    const dtd = `<!DOCTYPE r [<!ENTITY catalog:label 'ok'>${attributes}]>`;
    expect(prepareXml(dtd + "<r>&catalog:label;</r>", javaDtd())).toBe(
      '<r a="a" b="b">ok</r>',
    );
    expect(() =>
      prepareXml("<!DOCTYPE r [<!ENTITY catalog:label 'ok'>]><r/>"),
    ).toThrow("The internal XML entity declaration is malformed");
  });

  it("counts admitted external entities in the configured declaration budget", () => {
    const text =
      "<!DOCTYPE r [<!ENTITY label 'catalog'><!NOTATION image SYSTEM 'urn:sample:media'><!ENTITY asset SYSTEM 'urn:sample:asset' NDATA image>]><r/>";
    const configuration = (maxEntityDeclarations) =>
      new OWLOntologyLoaderConfiguration({
        behaviorProfileId: "java-owlapi-5.5.1",
        maxEntityDeclarations,
      });
    expect(prepareXml(text, configuration(2))).toBe("<r/>");
    expect(() => prepareXml(text, configuration(1))).toThrow(
      expect.objectContaining({
        resource: "maxEntityDeclarations",
        limit: 1,
        observed: 2,
      }),
    );
  });

  it("admits XML public identifiers and public-only notation identifiers without using them", () => {
    const text = `<!DOCTYPE r PUBLIC "-//Example//Catalog 1.0//EN" "urn:example:dtd" [
      <!NOTATION catalog PUBLIC '-//Example//Catalog 1.0//EN'>
      <!ENTITY manual PUBLIC '-//Example//Manual//EN' 'urn:example:manual' NDATA catalog>
    ]><r/>`;
    expect(prepareXml(text, javaDtd()).trim()).toBe("<r/>");
  });

  it.each([
    '<!DOCTYPE r PUBLIC "Catalog & list" "urn:example:dtd">',
    '<!DOCTYPE r [<!NOTATION catalog PUBLIC "Catalog\tlist">]>',
    '<!DOCTYPE r [<!ENTITY manual PUBLIC "Catalog é" "urn:example:manual">]>',
    '<!DOCTYPE r [<!ENTITY % definitions PUBLIC "Catalog [list]" "urn:example:dtd">]>',
  ])(
    "rejects characters excluded from XML public identifiers in %j",
    (doctype) => {
      expect(() => prepareXml(doctype + "<r/>", javaDtd())).toThrow(
        expect.objectContaining({ code: "XML_PARSE_ERROR" }),
      );
    },
  );

  it("checks a declaration before scanning later parameter references", () => {
    const config = new OWLOntologyLoaderConfiguration({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    expect(() =>
      prepareXml("<!DOCTYPE r [<!ENTITY item invalid>%later;]><r/>", config),
    ).toThrow("The internal XML entity declaration is malformed");
  });

  it("checks execution while consuming a parameter replacement with no emitted XML", () => {
    const config = new OWLOntologyLoaderConfiguration({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    const reason = new Error("cancel declaration preparation");
    const check = jest
      .fn()
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        throw reason;
      });
    expect(() =>
      createXmlEntityPreparation(
        "<!DOCTYPE r [<!ENTITY % note '    '>%note;]>",
        config,
        { check },
      ),
    ).toThrow(reason);
    expect(check).toHaveBeenCalledTimes(4);
  });

  it.each([
    '<r attribute="markers &lt; > \' &amp;">plain text Ω😀</r>',
    "<r attribute='markers &lt; > \" &amp;'>plain text Ω😀</r>",
    "<?probe &undeclared;?>\n<r><!-- &undeclared; -->plain<![CDATA[&undeclared; < >]]></r>",
    "<r><!----><![CDATA[]]><?probe?></r>",
  ])("preserves markup and built-in references in %s", (text) => {
    expect(prepareXml(text)).toBe(text);
  });

  it("expands only references outside comments, CDATA, and processing instructions", () => {
    const text =
      '<!DOCTYPE r [<!ENTITY token "value">]><r a="&token;"><!-- &token; --><![CDATA[&token;]]><?p &token;?>&token;</r>';
    expect(prepareXml(text)).toBe(
      '<r a="value"><!-- &token; --><![CDATA[&token;]]><?p &token;?>value</r>',
    );
  });

  it("preserves the first failing chunk's exact byte observation", () => {
    const text = "<r>😀<!-- comment -->tail</r>";
    expect(() => prepareXml(text, { maxExpandedXmlBytes: 5 })).toThrow(
      ResourceLimitError,
    );
    try {
      prepareXml(text, { maxExpandedXmlBytes: 5 });
    } catch (error) {
      expect(error).toMatchObject({
        resource: "maxExpandedXmlBytes",
        limit: 5,
        observed: 23,
      });
    }
    expect(
      prepareXml(text, {
        maxExpandedXmlBytes: new TextEncoder().encode(text).length,
      }),
    ).toBe(text);
  });
});

it.each([true, false])(
  "admits each child before growing the parent, cached child first: %s",
  (childFirst) => {
    const child = '<!ENTITY x "éabc">',
      parent = '<!ENTITY phrase "&x;&x;&x;">';
    const text =
      "<!DOCTYPE r [" +
      (childFirst ? child + parent : parent + child) +
      "]><r>&phrase;</r>";
    expect(
      prepareXml(text, {
        maxEntityReplacementLength: 15,
        maxEntityExpansionDepth: 2,
      }),
    ).toBe("<r>éabcéabcéabc</r>");
    // Nine raw parent bytes fit. Its second five-byte child is the first excess.
    expect(() => prepareXml(text, { maxEntityReplacementLength: 9 })).toThrow(
      expect.objectContaining({
        resource: "maxEntityReplacementLength",
        limit: 9,
        observed: 10,
      }),
    );
    expect(() => prepareXml(text, { maxEntityExpansionDepth: 1 })).toThrow(
      expect.objectContaining({
        resource: "maxEntityExpansionDepth",
        limit: 1,
        observed: 2,
      }),
    );
  },
);

it("measures both raw and resolved replacement lengths in UTF-8 bytes", () => {
  const text = '<!DOCTYPE r [<!ENTITY x "é猫">]><r>&x;</r>';
  expect(prepareXml(text, { maxEntityReplacementLength: 5 })).toBe(
    "<r>é猫</r>",
  );
  expect(() => prepareXml(text, { maxEntityReplacementLength: 4 })).toThrow(
    expect.objectContaining({
      resource: "maxEntityReplacementLength",
      observed: 5,
    }),
  );
});

describe("XML entity diagnostic offsets", () => {
  const javaConfig = (sourceLocations) =>
    new OWLOntologyLoaderConfiguration({
      behaviorProfileId: "java-owlapi-5.5.1",
      sourceLocations,
    });

  it.each([true, false])(
    "locates authored DTD-declared attributes with sourceLocations=%s",
    (sourceLocations) => {
      const doctype =
        '<!DOCTYPE r [<!ENTITY item "<child/>"><!ATTLIST r reference CDATA #IMPLIED>]>';
      const token = '<r reference = "&item;"/>';
      const preceding = "<root><?p é😀?>";
      const { prepare } = createXmlEntityPreparation(
        doctype,
        javaConfig(sourceLocations),
      );
      const error = captureFailure(() =>
        prepare(token, positionAfter(preceding)),
      );
      expect(error).toMatchObject({
        code: "XML_PARSE_ERROR",
        message: "An XML entity used in an attribute contains markup",
        entityName: "item",
      });
      if (sourceLocations)
        expect(error.offset).toBe((preceding + token).indexOf("&item;"));
      else expect(error).not.toHaveProperty("offset");
    },
  );

  it("omits a source offset for an implicit attribute default", () => {
    const doctype =
      '<!DOCTYPE r [<!ENTITY item "<child/>"><!ATTLIST r reference CDATA "&item;">]>';
    const { prepare } = createXmlEntityPreparation(doctype, javaConfig(true));
    const error = captureFailure(() =>
      prepare("<r/>", positionAfter("<root>\n")),
    );
    expect(error).toMatchObject({
      code: "XML_PARSE_ERROR",
      message: "An XML entity used in an attribute contains markup",
      entityName: "item",
    });
    expect(error).not.toHaveProperty("offset");
  });

  it("counts earlier DTD attribute replacements in a reported reference offset", () => {
    const doctype =
      '<!DOCTYPE r [<!ENTITY original "longer-value"><!ENTITY bad "<child/>"><!ATTLIST r first CDATA #IMPLIED next CDATA #IMPLIED>]>';
    const { prepare } = createXmlEntityPreparation(doctype, javaConfig(true));
    const input = '<r first="&original;" next="&bad;"/>';
    const preceding = "<root>\n  <!--x-->";
    const failure = captureFailure(() =>
      prepare(input, positionAfter(preceding)),
    );
    expect(failure).toMatchObject({
      code: "XML_PARSE_ERROR",
      entityName: "bad",
      offset: (preceding + '<r first="longer-value" next="').length,
    });
  });

  it.each([true, false])(
    "counts an earlier namespace expansion for a DTD-declared attribute with sourceLocations=%s",
    (sourceLocations) => {
      const ns = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
      const input =
        `<!DOCTYPE r:RDF [<!ENTITY ns "${ns}"><!ATTLIST r:RDF xml:lang CDATA #IMPLIED>]>` +
        '<r:RDF xmlns:r="&ns;" xml:lang="&missing;"/>';
      const error = captureFailure(() =>
        prepareXml(input, javaConfig(sourceLocations)),
      );
      expect(error).toMatchObject({
        code: "XML_PARSE_ERROR",
        message: "The XML entity missing is not declared",
        entityName: "missing",
      });
      if (sourceLocations) expect(error.offset).toBe(71);
      else expect(error).not.toHaveProperty("offset");
    },
  );

  it("preserves undeclared attribute syntax and counts authored and default expansions once", () => {
    const doctype = `<!DOCTYPE r [<!ENTITY value 'with "quotes"'><!ATTLIST r reference CDATA "&value;">]>`;
    const source = doctype + '<r other\t =  "&value;&amp;"/>';
    expect(
      prepareXml(source, javaConfig(true).setEntityExpansionLimit("2")),
    ).toBe(
      '<r other\t =  "with &quot;quotes&quot;&amp;" reference="with &quot;quotes&quot;"/>',
    );
    expect(() =>
      prepareXml(source, javaConfig(true).setEntityExpansionLimit("1")),
    ).toThrow(
      expect.objectContaining({
        resource: "entityExpansionLimit",
        limit: 1,
        observed: 2,
      }),
    );
  });

  it.each([true, false])(
    "locates a lookup for an undeclared document entity with sourceLocations=%s",
    (sourceLocations) => {
      const document = "<!DOCTYPE r []>\n<r>é😀 &missing;</r>";
      const error = captureFailure(() =>
        prepareXml(document, { sourceLocations }),
      );
      expect(error).toMatchObject({
        code: "XML_PARSE_ERROR",
        message: "The XML entity missing is not declared",
        entityName: "missing",
      });
      if (sourceLocations) expect(error.offset).toBe("\n<r>é😀 ".length);
      else expect(error).not.toHaveProperty("offset");
    },
  );

  it.each(["<r a='&long;&short;&item;'/>", "<r a='&long;&short;&missing;'/>"])(
    "counts earlier replacement lengths before a failing reference in %s",
    (token) => {
      const doctype =
        '<!DOCTYPE r [<!ENTITY long "é😀abc"><!ENTITY short "x"><!ENTITY item "<child/>">]>';
      const { prepare } = createXmlEntityPreparation(doctype, javaConfig(true));
      const preceding = "<root>\n";
      const error = captureFailure(() =>
        prepare(token, positionAfter(preceding)),
      );
      expect(error).toMatchObject({
        code: "XML_PARSE_ERROR",
        entityName: token.includes("&item;") ? "item" : "missing",
        offset: (preceding + "<r a='é😀abcx").length,
      });
    },
  );
});

describe("DTD attribute preparation order", () => {
  const config = (limits) =>
    new OWLOntologyLoaderConfiguration({
      behaviorProfileId: "java-owlapi-5.5.1",
      ...limits,
    });

  it("accepts XML space around DTD enumeration choices", () => {
    const doctype =
      "<!DOCTYPE r [<!ATTLIST r t ( \tfirst\r\n | second \t) #IMPLIED>]>";
    expect(prepareXml(doctype + '<r t=" second "/>', config())).toBe(
      '\r\n<r t="second"/>',
    );
  });

  it.each(["first second|third", "first| \t |third"])(
    "rejects an invalid DTD enumeration choice in %s",
    (choices) => {
      const input = `<!DOCTYPE r [<!ATTLIST r t (${choices}) #IMPLIED>]><r/>`;
      expect(() => prepareXml(input, config())).toThrow(
        "An XML attribute enumeration is malformed",
      );
    },
  );

  it.each([
    [7, { resource: "maxExpandedXmlBytes", limit: 7, observed: 8 }],
    [
      8,
      {
        code: "XML_PARSE_ERROR",
        parserMessage: "Malformed reference",
        offset: 8,
      },
    ],
  ])(
    "charges the folded separator before a malformed reference at cap %i",
    (limit, expected) => {
      const input =
        '<!DOCTYPE r [<!ATTLIST r t NMTOKENS #IMPLIED>]><r t="a &bad "/>';
      expect(() =>
        prepareXml(input, config({ maxExpandedXmlBytes: limit })),
      ).toThrow(expect.objectContaining(expected));
    },
  );

  it.each([
    ["r", "marker CDATA #IMPLIED"],
    ["\u1680", "\u1680 CDATA #IMPLIED"],
    ["r", "\u1680 ( \u1680 | expanded ) #IMPLIED"],
  ])(
    "retains XML name characters outside XML whitespace on %s with %s",
    (element, declaration) => {
      const opening = (element === "r" ? "" : "<r>") + `<${element} \u1680="`;
      const tail = '" other\t = "ordinary"/>' + (element === "r" ? "" : "</r>");
      const doctype = `<!DOCTYPE r [<!ENTITY e "expanded"><!ATTLIST ${element} ${declaration}>]>`;
      const prepared = prepareXml(doctype + opening + "&e;" + tail, config());
      expect(prepared).toBe(opening + "expanded" + tail);
      expect(() => readPreparedXml(prepared)).not.toThrow();
    },
  );

  it("retains a contiguous lexical span of unchanged built-in attribute references", () => {
    const body = '<r a="' + "text &amp; &lt; &#32; ".repeat(64) + '"/>';
    const input = "<!DOCTYPE r [<!ATTLIST other title CDATA #IMPLIED>]>" + body;
    const advance = jest.spyOn(XmlPosition.prototype, "advance");
    try {
      expect(prepareXml(input, config())).toBe(body);
      expect(advance.mock.calls).toEqual([[body]]);
    } finally {
      advance.mockRestore();
    }
  });

  it.each([
    ['<r a="abcdef&amp;">&missing;</r>', '<r a="abcdef'.length],
    ["<r>abcdef&missing;</r>", "<r>abcdef".length],
  ])(
    "charges buffered markup before an undeclared ordinary text entity in %s",
    (body, observed) => {
      const input =
        "<!DOCTYPE r [<!ATTLIST other title CDATA #IMPLIED>]>" + body;
      expect(() =>
        prepareXml(input, config({ maxExpandedXmlBytes: 5 })),
      ).toThrow(
        expect.objectContaining({
          resource: "maxExpandedXmlBytes",
          limit: 5,
          observed,
        }),
      );
    },
  );

  it.each(["", "<!DOCTYPE r []>"])(
    "charges the prefix before a general entity without an ATTLIST (%s)",
    (doctype) => {
      expect(() =>
        prepareXml(
          doctype + "<r>abcdef&missing;</r>",
          config({ maxExpandedXmlBytes: 5 }),
        ),
      ).toThrow(
        expect.objectContaining({
          resource: "maxExpandedXmlBytes",
          limit: 5,
          observed: "<r>abcdef".length,
        }),
      );
    },
  );

  it.each([
    ["CDATA", 19],
    ["NMTOKENS", 17],
  ])(
    "charges the first over-limit normalized %s span before later built-ins",
    (type, observed) => {
      const doctype = `<!DOCTYPE r [<!ATTLIST r t ${type} #IMPLIED>]>`;
      const input = doctype + '<r t="' + "\t&amp;".repeat(12) + '"/>';
      expect(() =>
        prepareXml(input, config({ maxExpandedXmlBytes: 16 })),
      ).toThrow(
        expect.objectContaining({
          resource: "maxExpandedXmlBytes",
          limit: 16,
          observed,
        }),
      );
    },
  );

  it("charges a bounded part of a long declared lexical value", () => {
    const value = "\t".repeat(12_000);
    const input =
      '<!DOCTYPE r [<!ATTLIST r t CDATA #IMPLIED>]><r t="' + value + '"/>';
    const limit = 16;
    const error = captureFailure(() =>
      prepareXml(input, config({ maxExpandedXmlBytes: limit })),
    );
    expect(error).toMatchObject({ resource: "maxExpandedXmlBytes", limit });
    expect(error.observed).toBeGreaterThan(limit);
    expect(error.observed).toBeLessThan(value.length);
  });

  it.each([
    ["x".repeat(4095) + "😀&#x0020;tail", "x".repeat(4095) + "😀 tail"],
    ["x".repeat(4095) + "&#x0020;tail", "x".repeat(4095) + " tail"],
    ["x".repeat(4095) + "&#65;tail", "x".repeat(4095) + "&#65;tail"],
    ["head&#x" + "0".repeat(4_100) + "20;tail", "head tail"],
  ])(
    "preserves complete Unicode scalars and numeric spaces across bounded spans",
    (value, normalized) => {
      const input =
        '<!DOCTYPE r [<!ATTLIST r t NMTOKENS #IMPLIED>]><r t="' + value + '"/>';
      const expected = '<r t="' + normalized + '"/>';
      const limit = new TextEncoder().encode(expected).length;
      expect(prepareXml(input, config({ maxExpandedXmlBytes: limit }))).toBe(
        expected,
      );
    },
  );

  it("reports a malformed quoted reference before charging later undeclared attributes", () => {
    const body = '<r a="&bad " b="a later attribute"/>';
    const input = "<!DOCTYPE r [<!ATTLIST other title CDATA #IMPLIED>]>" + body;
    const limit = '<r a="&bad " b="'.length;
    const error = captureFailure(() =>
      prepareXml(input, config({ maxExpandedXmlBytes: limit })),
    );
    expect(error).toMatchObject({
      code: "XML_PARSE_ERROR",
      parserMessage: "Malformed reference",
      line: 1,
      column: 7,
      offset: 6,
    });
  });

  it.each([
    ["   one   ", "   one   "],
    ["   one  &supplied;   ", "   one     two words       "],
  ])(
    "locates a tokenized entity-policy error before folding %s",
    (authoredPrefix, expandedPrefix) => {
      const doctype =
        '<!DOCTYPE r [<!ENTITY supplied "   two words    "><!ATTLIST r labels NMTOKENS #IMPLIED>]>';
      const opening = '<r labels = "';
      const input = doctype + opening + authoredPrefix + '&missing;"/>';
      expect(() => prepareXml(input, config())).toThrow(
        expect.objectContaining({
          code: "XML_PARSE_ERROR",
          message: "The XML entity missing is not declared",
          offset: (opening + expandedPrefix).length,
        }),
      );
    },
  );

  it("uses the folded position for malformed lexical syntax in the same kind of value", () => {
    const input =
      '<!DOCTYPE r [<!ATTLIST r labels NMTOKENS #IMPLIED>]><r labels = "   one   &bad "/>';
    const offset = '<r labels="one '.length;
    expect(() => prepareXml(input, config())).toThrow(
      expect.objectContaining({
        code: "XML_PARSE_ERROR",
        parserMessage: "Malformed reference",
        line: 1,
        column: offset + 1,
        offset,
      }),
    );
  });

  it("charges earlier prepared tokens and the tag prefix before later attribute errors", () => {
    const doctype =
      '<!DOCTYPE r [<!ENTITY first "long-first"><!ENTITY second "é猫"><!ATTLIST r marker CDATA #IMPLIED>]>';
    const preceding = "<root>é";
    const token = '<r a="&first;" b="&second;" c="&missing;"/>';
    const preparedThroughSecond = preceding + '<r a="long-first" b="é猫';
    const measured = new TextEncoder().encode(preparedThroughSecond).length;
    const { prepare } = createXmlEntityPreparation(
      doctype,
      config({ maxExpandedXmlBytes: measured - 1 }),
    );
    expect(prepare(preceding)).toBe(preceding);
    expect(() => prepare(token, positionAfter(preceding))).toThrow(
      expect.objectContaining({
        resource: "maxExpandedXmlBytes",
        limit: measured - 1,
        observed: measured,
      }),
    );
  });

  it.each([
    ["", "first", "<r>".length],
    ['<!ENTITY first "é猫 longer">', "second", '<r>é猫 longer<b ref="'.length],
  ])(
    "finishes the preceding document text before a later ATTLIST attribute",
    (entity, name, offset) => {
      const input =
        `<!DOCTYPE r [${entity}<!ATTLIST b marker CDATA #IMPLIED>]>` +
        '<r>&first;<b ref="&second;"/></r>';
      expect(() => prepareXml(input, config())).toThrow(
        expect.objectContaining({
          code: "XML_PARSE_ERROR",
          entityName: name,
          offset,
        }),
      );
    },
  );

  it.each([true, false])(
    "reports an unfinished quoted reference before later lookups with sourceLocations=%s",
    (sourceLocations) => {
      const input =
        '<!DOCTYPE r [<!ATTLIST r marker CDATA #IMPLIED>]><r a="&broken" b="&missing;"/>';
      const error = captureFailure(() =>
        prepareXml(input, config({ sourceLocations })),
      );
      expect(error).toMatchObject({
        code: "XML_PARSE_ERROR",
        parserMessage: "Malformed reference",
      });
      if (sourceLocations) expect(error.offset).toBe('<r a="'.length);
      else expect(error).not.toHaveProperty("offset");
    },
  );

  it("charges a tokenized attribute's normalized value and leaves incomplete suffix markup intact", () => {
    const doctype =
      '<!DOCTYPE r [<!ENTITY spaces "     "><!ATTLIST r labels NMTOKENS #IMPLIED>]>';
    const input =
      doctype + '<r labels="  one&#x0020;&spaces;&#32;two  " /><next attr="';
    const expected = '<r labels="one two" /><next attr="';
    expect(
      prepareXml(
        input,
        config({
          maxExpandedXmlBytes: new TextEncoder().encode(expected).length,
        }),
      ),
    ).toBe(expected);
  });

  it("charges text retained from a tokenized value before the next entity lookup", () => {
    const doctype =
      '<!DOCTYPE r [<!ENTITY first " leading   value   "><!ATTLIST r labels NMTOKENS #IMPLIED>]>';
    const input = doctype + '<r labels="&first;&missing;"/>';
    const observed = '<r labels="leading value'.length;
    expect(() =>
      prepareXml(input, config({ maxExpandedXmlBytes: observed - 1 })),
    ).toThrow(
      expect.objectContaining({
        resource: "maxExpandedXmlBytes",
        limit: observed - 1,
        observed,
      }),
    );
  });

  it("seeds the attribute budget with retained bytes from before the preparer", () => {
    const doctype =
      '<!DOCTYPE r [<!ENTITY first "classification1"><!ATTLIST r a CDATA #IMPLIED>]>';
    const { prepare } = createXmlEntityPreparation(
      doctype,
      config({ maxExpandedXmlBytes: 23 }),
      { precedingBytes: 4 },
    );
    expect(() => prepare('<r a="&first;&missing;"/>')).toThrow(
      expect.objectContaining({
        resource: "maxExpandedXmlBytes",
        limit: 23,
        observed: 25,
      }),
    );
  });

  it.each([true, false])(
    "locates malformed authored values in the prepared document with sourceLocations=%s",
    (sourceLocations) => {
      const doctype =
        '<!DOCTYPE r [<!ENTITY text "é😀more"><!ATTLIST r title CDATA #IMPLIED>]>';
      const { prepare } = createXmlEntityPreparation(
        doctype,
        config({ sourceLocations }),
      );
      const token = '<r first="&text;"\n title \n = "&unfinished"/>';
      const error = captureFailure(() =>
        prepare(token, positionAfter("<!-- marker -->\r\n")),
      );
      expect(error).toMatchObject({
        code: "XML_PARSE_ERROR",
        parserMessage: "Malformed reference",
      });
      if (sourceLocations)
        expect(error).toMatchObject({
          line: 3,
          column: 9,
          offset: '<!-- marker -->\r\n<r first="é😀more"\n title="'.length,
        });
      else
        for (const field of ["line", "column", "offset"])
          expect(error).not.toHaveProperty(field);
    },
  );

  it("reports a malformed default attribute without inventing a source position", () => {
    const input = '<!DOCTYPE r [<!ATTLIST r title CDATA "&unfinished">]>\n<r/>';
    const error = captureFailure(() => prepareXml(input, config()));
    expect(error).toMatchObject({
      code: "XML_PARSE_ERROR",
      parserMessage: "Malformed reference",
    });
    for (const field of ["line", "column", "offset"])
      expect(error).not.toHaveProperty(field);
  });

  it.each([Infinity, '<r a="expanded" t="a'.length])(
    "expands earlier DTD values before the terminal less-than with a byte limit of %s",
    (maxExpandedXmlBytes) => {
      const doctype =
        '<!DOCTYPE r [<!ENTITY x "expanded"><!ATTLIST r t CDATA #IMPLIED later CDATA "unreached default">]>';
      const entities = createXmlEntityPreparation(
        doctype,
        config({ maxExpandedXmlBytes }),
      );
      const offset = '<r a="expanded" t="a'.length;
      const reader = new XmlEventReader();

      expect(() =>
        reader.writeToken(
          prepareMalformedXmlOpen(
            { text: '<r a="&x;" t="a', quote: '"', lessThan: true },
            {
              position: new XmlPosition(),
              precedingBytes: 0,
              maxExpandedXmlBytes,
              entities,
            },
          ),
        ),
      ).toThrow(
        expect.objectContaining({
          parserMessage: "An attribute value cannot contain <",
          line: 1,
          column: offset + 1,
          offset,
        }),
      );
    },
  );

  it.each([
    ["\u0001", "Invalid XML character"],
    ["&#0;", "Invalid character reference: &#0;"],
  ])(
    "reports %s in the value prefix before the terminal less-than",
    (lexical, parserMessage) => {
      for (const entities of [
        undefined,
        createXmlEntityPreparation(
          "<!DOCTYPE r [<!ATTLIST r t CDATA #IMPLIED>]>",
          config(),
        ),
      ]) {
        const opening = '<r t="';
        const reader = new XmlEventReader();
        const prepared = prepareMalformedXmlOpen(
          { text: opening + lexical, quote: '"', lessThan: true },
          {
            position: new XmlPosition(),
            precedingBytes: 0,
            maxExpandedXmlBytes: Infinity,
            entities,
          },
        );
        expect(() => reader.writeToken(prepared)).toThrow(
          expect.objectContaining({
            parserMessage,
            line: 1,
            column: opening.length + 1,
            offset: opening.length,
          }),
        );
      }
    },
  );

  it.each(["<r>&#0; &bad </r>", '<r>&#0; &bad <b title="&unknown;"/></r>'])(
    "lets the reader report an earlier ordinary text fault despite an unrelated ATTLIST in %s",
    (text) => {
      const input = "<!DOCTYPE r [<!ATTLIST b title CDATA #IMPLIED>]>" + text;
      const prepared = prepareXml(input, config());
      expect(prepared).toBe(text);
      expect(() => readPreparedXml(prepared)).toThrow(
        expect.objectContaining({
          code: "XML_PARSE_ERROR",
          parserMessage: "Invalid character reference: &#0;",
          offset: 3,
        }),
      );
    },
  );
});

function positionAfter(text) {
  const position = new XmlPosition();
  position.advance(text);
  return position;
}

function captureFailure(operation) {
  try {
    operation();
  } catch (error) {
    return error;
  }
  throw new Error("Expected XML entity preparation to fail");
}
