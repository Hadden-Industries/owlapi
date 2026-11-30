import { prepareXml } from "./xmlEntityPolicy.js";
import { ResourceLimitError } from "../../../io/errors.js";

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
