import { createXmlEntityPreparation, prepareXml } from "./xmlEntityPolicy.js";
import { ResourceLimitError } from "../../../io/errors.js";
import { OWLOntologyLoaderConfiguration } from "../../../model/owlOntologyLoaderConfiguration.js";

describe("XML entity preparation boundaries", () => {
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
      const error = captureFailure(() => prepare(token, preceding.length));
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
    const error = captureFailure(() => prepare("<r/>", 43));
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
    const failure = captureFailure(() => prepare(input, 17));
    expect(failure).toMatchObject({
      code: "XML_PARSE_ERROR",
      entityName: "bad",
      offset: 17 + '<r first="longer-value" next="'.length,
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
      const error = captureFailure(() => prepare(token, preceding.length));
      expect(error).toMatchObject({
        code: "XML_PARSE_ERROR",
        entityName: token.includes("&item;") ? "item" : "missing",
        offset: (preceding + "<r a='é😀abcx").length,
      });
    },
  );
});

function captureFailure(operation) {
  try {
    operation();
  } catch (error) {
    return error;
  }
  throw new Error("Expected XML entity preparation to fail");
}
