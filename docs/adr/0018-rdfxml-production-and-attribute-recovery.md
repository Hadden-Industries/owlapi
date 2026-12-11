# RDF/XML productions and compatible attribute recovery

Status is accepted for OwlAPI 0.2.0.
The repository owner approved the narrow compatible recovery in `normative-v1`.
The 0.2.0 pilot includes it together with the other approved runtime changes.
[DEC-108](../plans/2026-12-11-post-0.1.0-runtime-and-release-remediation.md#engineering-decisions-and-change-boundaries)

## Normative grammar

Identify node, property and attribute roles after XML namespace and infoset processing.
The five unqualified legacy spellings `ID`, `about`, `resource`, `parseType` and `type` map to RDF in their valid positions.
An unqualified spelling and its qualified alias cannot occur together, regardless of their order.
The XML Base and language scopes apply to the entire element.
An empty IRI reference resolves against its effective base.

Resource-valued properties admit one child node or an explicit resource or node identifier.
A datatype excludes resource or node identifiers and child nodes.
An empty property's `rdf:type` attribute produces a named term.
The outer statement of an identified empty collection links to `rdf:nil` and receives its own reification.
XML whitespace remains permitted where the production allows it, while XMLLiteral markup follows the literal grammar.

The supported RDF 1.2 controls resolve an IRI reifier against the effective base and validate a blank reifier as an NCName.
The two reifier attributes are exclusive.
The `rdf:reifies` assertion uses the selected output graph and its contained triple term has the default graph.
An explicit `1.2` or `1.2-basic` version scope enables `its:dir`.
Its scope can inherit or reset direction, and the attribute order cannot change it.
Unsupported parseType values, including the unsupported triple production, retain the established XMLLiteral fallback.
[RDF/XML 1.1](https://www.w3.org/TR/2014/REC-rdf-syntax-grammar-20140225/) · [RDF 1.2 XML working draft used for supported controls](https://www.w3.org/TR/2026/WD-rdf12-xml-20261210/)

## Compatible attribute recovery

With explicit compatible mode and a selected or positively detected RDF/XML format, skip an unqualified non-legacy attribute on a node or property element or an otherwise disallowed attribute on the `rdf:RDF` wrapper.
First apply namespace and XML Base/language handling and the recognized RDF version and ITS controls.
Keep the same RDF graph as the document with the skipped attribute removed.
For example, the Library of Congress spelling `lclang` contributes neither a predicate nor a language.
The document can still supply an ordinary `xml:lang`.

Emit `RDFXML_STRAY_ATTRIBUTE_SKIPPED` with severity `warning` and the authored attribute name in the affected document's context.
Include the prepared source position when enabled.
The warning is mandatory even when optional warnings are disabled.
Strict and preserve refuse these stray attributes.
Malformed XML, alias collisions, and invalid node/property productions remain fatal in every normative mode.
An indeterminate detector result allows a strict attempt, including for valid wrapper-less typed nodes.

## Java compatibility

The locked Java OWLAPI 5.5.1 parser determines the Java profile's behavior in these areas.
On the tested documents, Java retains some unqualified node attributes as literal predicates, can ignore a property attribute without an explicit target, and associates a property with the last of two nested resource children while retaining both children's statements.
An explicit resource or blank target with a datatype can receive a separate Java datatype annotation.
Java uses lowercase `rdf:statement` for generated ID reification and types nonempty collection cells `rdf:List`.
Authored IRIs such as an explicitly written `rdf:Statement` keep their spelling.
The pinned Java comparison covers ordinary description, attributes, resources, collections and reification with both whole and split JavaScript input.
[Java reference identity](../compatibility/profiles/java-owlapi-5.5.1/provenance.json)
