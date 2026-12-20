/** Private manager/parser seam; custom parsers retain their public parse contract. */
import { javaTraversalEnabled } from "../../behavior/javaRdfTraversal.js";
import { usesJavaRdfHandlerOrder } from "../../behavior/ontologyBehaviorContext.js";
const preparations = new WeakMap();
const buildReceivers = new WeakMap();
const importObservers = new WeakMap();

export const preparesJavaRdf = (parser, configuration, profile) =>
  preparations.has(parser) &&
  javaTraversalEnabled(configuration) &&
  usesJavaRdfHandlerOrder(profile, configuration.parsingMode);

/** Only the manager's own parser transaction may receive an admitted axiom table. */
export const registerOntologyBuildReceiver = (
  transaction,
  receive,
  observe,
) => {
  buildReceivers.set(transaction, receive);
  if (observe) importObservers.set(transaction, observe);
};

const observeJavaImports = (transaction, prepared) =>
  importObservers.get(transaction)?.(prepared);

export const acceptsOntologyBuild = (transaction) =>
  buildReceivers.has(transaction);

/** Apply the published RDF header, imports, axioms and diagnostics in their observable order. */
export async function publishRdfTranslation(
  {
    context,
    ontology,
    buildBuffer,
    checkPublication,
    pauseImports,
    resumeImports,
  },
  transaction,
) {
  checkPublication?.();
  const candidates = context.javaRdfOntologyIdCandidates;
  if (!candidates) transaction.setOntologyID(ontology.getOntologyID());
  transaction.addAnnotations(ontology.getAnnotations());
  const declarations = ontology.getImportsDeclarations();
  // Only the manager's dependency submission is outside translation time.
  // A rejected submission ends this attempt and owns its original failure.
  pauseImports?.();
  await transaction.addImportsDeclarations(declarations);
  resumeImports?.();
  checkPublication?.();
  const receive = buildReceivers.get(transaction);
  if (receive && buildBuffer) receive(buildBuffer);
  else transaction.addAxioms(ontology.getAxioms());
  if (candidates) {
    if (context.javaRdfOriginalID)
      transaction.setOntologyID(
        ontology.getOntologyID(),
        candidates,
        context.javaRdfOriginalID,
      );
    else transaction.setOntologyID(ontology.getOntologyID(), candidates);
  }
  if (context.sourceStructure)
    transaction.setSourceStructure(context.sourceStructure);
  for (const diagnostic of context.diagnostics)
    transaction.addDiagnostic(diagnostic);
}

export const registerRdfDocumentPreparation = (parser, prepare) => {
  preparations.set(parser, prepare);
};

/** Return undefined for non-RDF parsers, whose syntax already identifies entities. */
export const prepareRdfDocument = (
  parser,
  source,
  transaction,
  configuration,
) => preparations.get(parser)?.(source, transaction, configuration);

/** Transfer a prepared projection only after the manager accepts its imports. */
export async function handOffRdfDocument(
  prepared,
  transaction,
  documentFormat,
  populate,
) {
  try {
    const javaHistory = prepared.javaPrepared
      ? observeJavaImports(transaction, prepared)
      : undefined;
    if (!prepared.deferOntologyIdentity)
      transaction.setOntologyID(prepared.ontology.getOntologyID());
    await transaction.addImportsDeclarations(
      prepared.ontology.getImportsDeclarations(),
    );
    transaction.setDocumentFormat(documentFormat);
    const reconstruct = acceptsOntologyBuild(transaction)
      ? prepared.reconstruct
      : prepared.reconstruct.bind(prepared);
    return {
      javaPrepared: prepared.javaPrepared,
      dispose: prepared.dispose,
      javaHistory,
      declarations: prepared.declarations,
      sourceComplete: prepared.sourceComplete,
      sourceRoles: prepared.sourceRoles,
      discoverSourceRoles: prepared.discoverSourceRoles,
      reconstruct: async (
        declarations,
        completedTransaction,
        sourceRoles,
        javaImportedSignature,
      ) =>
        populate(
          await reconstruct(
            declarations,
            sourceRoles,
            acceptsOntologyBuild(completedTransaction),
            javaImportedSignature,
            javaHistory,
          ),
          completedTransaction,
        ),
    };
  } catch (error) {
    prepared.dispose?.();
    throw error;
  }
}
