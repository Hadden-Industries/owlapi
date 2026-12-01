## Changes, migration and limitations

0.1.0 is the target for OwlAPI's first stable release.
These changes build on rc.3.

### Changes

- Load, query, edit, and save OWL 2 ontologies in Node.js and modern browsers.
  Work with import closures, merge ontologies, render Manchester Syntax, and configure RDF/XML output.
- Choose between OWL defaults and the documented Java OWLAPI 5.5.1 behavior.
  The Node document loader supports file and network access with authorization that you supply.
- Load UTF-8 bytes directly from a `Uint8Array`, or supply a `StreamDocumentSource` that can open a fresh reader for each parser attempt.
  Save to a `StreamDocumentTarget` to consume output in chunks.
  Multiline RDF/XML with a relative IRI now reports the missing base when the caller omits a format hint.
- In compatible RDF loads, both profiles keep separate annotated axioms when the document contains separate `owl:Axiom` nodes.
  The Java profile also reproduces the property domains in FOAF and SIOC and the detached self annotation in OntoViBe.
  These distinctions affect axiom lookup, removal and round trips.
- The Java profile preserves one-operand unions and intersections in compatible RDF loads, retains annotations on repeated property chains and subclass restrictions, and renders standalone Manchester intersections with inline `and`.
  The [profile guide](https://github.com/Hadden-Industries/owlapi/blob/v0.1.0/docs/compatibility/behavior-profiles.md#failure-metadata-and-query-contracts) also documents Java’s namespace, `getPunnedIRIs()` and RDF metadata behavior.
- Read and save the supported structural SWRL rules with the Java profile, including same-individual and different-individuals atoms.
  Applications can opt into rule-aware dispatch with `AXIOM_KINDS_WITH_SWRL` or `OWL_OBJECT_KINDS_WITH_SWRL`.
- Use the [shared Java and JavaScript report](https://github.com/Hadden-Industries/owlapi/blob/v0.1.0/README.md#compare-java-and-javascript) to compare complete ontology loads and individual API workloads.
  On the four measured Universal Ontology roots, the installed JS build completed warm Java-profile loads 35–36% sooner than the pre-change source checkout on the same Windows host.
  The chooser study records the change from decoded text to streamed input, sample sizes and peak memory.
- Query large models with compact axiom indexes.
  Profile checks and locality extraction also reuse traversal work and keep their documented limits and cancellation behavior.
- Normative merges snapshot the source axioms before target creation.
  RDF/XML saves charge the output byte budget for complete closing tags.
- Check OWL 2 DL, EL, QL, and RL profiles and extract modules with syntactic locality.
  DL source assessment covers the retained structures described in the [behavior profile contract](https://github.com/Hadden-Industries/owlapi/blob/v0.1.0/docs/compatibility/behavior-profiles.md).
- Prevent a Node.js 24.0.0 stack overflow when saving large OWL/XML and Turtle documents.
  Refresh the runtime dependency graph.
- Find exact install commands, a runnable first example, and browser deployment options in the [README](https://github.com/Hadden-Industries/owlapi/blob/v0.1.0/README.md).
  The API reference uses the same `owlapi` imports.

### Migration

- From rc.3, update the exact version in your manifest and lockfile.
  The public import paths and default `normative-v1` profile carry over.
  Check your application's loading and storage workflows after upgrading.
- From an earlier prerelease or Java OWLAPI, review mutation results, storage targets, and resource defaults in the [migration guide](https://github.com/Hadden-Industries/owlapi/blob/v0.1.0/README.md#upgrade-or-migrate).
  Choose `java-owlapi-5.5.1` explicitly if you rely on Java's `ChangeApplied` results, sequential changes, or append behavior.

### Limitations

Java compatibility covers the members and behavior listed in the [Java compatibility reference](https://github.com/Hadden-Industries/owlapi/blob/v0.1.0/docs/compatibility/java-api-surface.md).
The report retains refusals and diagnostic measurements alongside qualified comparisons.
Its main strict-mode rows compare strict JavaScript parsing with native Java’s default `setStrict(false)`.
The [profile contract](https://github.com/Hadden-Industries/owlapi/blob/v0.1.0/docs/compatibility/behavior-profiles.md#failure-metadata-and-query-contracts) also documents separate native strict controls.
The package covers structural OWL APIs and profile checks.
With the named Java profile, compatible RDF/XML and Functional Syntax preserve the supported rule atoms with variables and direct literal rule annotations across edits and saves.
Unsupported rules reject the entire document.
General rule authoring, rule execution, reasoning and browser transport through `owlapi/io/node` remain outside the release scope.

### Contributor tooling

- Development installs enforce the npm minimum declared in the [package manifest](https://github.com/Hadden-Industries/owlapi/blob/v0.1.0/package.json).
  Release builds use the exact producer toolchain.
  Refresh locked development dependencies.
- Install Markdown Quality and its matching native package from the root npm lockfile.
  Keep read-only Markdown checks and previews separate from explicit formatting writes.
- Use JSON Quality's complete repository check and newline-delimited JSON diagnostics.
  Formatting and normalization preflight the full corpus before writing selected files.
- Authenticate packages bundled inside dependency archives through the owning archive.
  Reuse verified evidence for unchanged artifacts and bound recovery from native scanner failures.
- Run the early source checks before native candidate qualification.
  The aggregate lint command runs the combined source and JSON identity ESLint checks once.

### Release checks

- Check the documentation inside the package against its identity, exports, runnable examples, and release notes.
- Verify the pinned ontology corpus and consumer-facing OWL operations on the installed candidate.
  Browser qualification checks the complete JSPM module closure against its reviewed SHA-384 pins.
  Release verification also checks the runtime dependency graphs of the original npm installations.
- Stage the tarball that passed qualification and tie registry verification and recovery to the original npm write attempt.
