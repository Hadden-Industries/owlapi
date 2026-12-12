import { ResourceLimitError } from "../../../io/errors.js";
import { utf8LengthAfter } from "../../utf8Length.js";
import { XmlChunkTokens } from "./xmlChunkTokens.js";
import { XmlPosition, XmlReadError } from "./xmlDiagnostics.js";
import {
  createXmlEntityPreparation,
  isBuiltInXmlReference,
  prepareMalformedXmlOpen,
  xmlEntityPreparationSteps,
} from "./xmlEntityPolicy.js";
import { XmlGeneralEntityTokens } from "./xmlGeneralEntityTokens.js";
import { xmlProcessingPolicy } from "./xmlProcessingPolicy.js";

const xmlDeclarationStart = /^<\?xml(?:[ \t\r\n]|\?)/u;
const generalEntity = /^&([^;&<> \t\r\n]+);$/u;
const entityBoundary = Object.freeze({ kind: "textBoundary" });
export const xmlPreparationCheckpoint = Symbol("XML preparation checkpoint");

/** Incremental XML preparation shared by both syntax drivers. Each iterator
 * yields the verified prefix before reporting a pending XML or decoder error.
 * The consumer keeps control of when to publish a completed element.
 */
export function createXmlPreparation(
  configuration,
  {
    check,
    resolveUndeclaredReferences = false,
    trackOrigins = false,
    cooperative = false,
    expandedByteMessage = "The expanded XML byte limit was exceeded",
    invalidDoctype = (position) =>
      new XmlReadError(
        "One XML DOCTYPE is permitted before the document element",
        position,
      ),
  } = {},
) {
  const { maxExpandedXmlBytes: limit, sourceLocations } = configuration;
  const limits = { ...xmlProcessingPolicy(configuration), sourceLocations };
  const position = new XmlPosition();
  const entityText = new XmlGeneralEntityTokens();
  let entities = resolveUndeclaredReferences
    ? createXmlEntityPreparation(undefined, configuration)
    : undefined;
  let replacement;
  let hasDoctype = false;
  let beforeRoot = true;
  let expandedBytes = 0;
  let lastUnit;
  const authored = new XmlChunkTokens({
    ...limits,
    sourceOrigins: trackOrigins,
    trackDtdOutputFloor: Number.isFinite(limit) ? () => hasDoctype : undefined,
    check,
    markupPosition: () => position,
    checkLimitPrefix,
    reportMarkupBoundaries: () => entityText.hasPendingReference(),
    reportMalformedOpen: () => !replacement?.hasPendingMarkup(),
    expandedByteBudget: () =>
      hasDoctype
        ? undefined
        : {
            limit,
            precedingBytes: expandedBytes,
            isDeclaredReference: resolveUndeclaredReferences
              ? isBuiltInXmlReference
              : undefined,
          },
  });

  function checkLimitPrefix(kind, prefix, error, entityMarkup = false) {
    if (kind === "instruction") {
      checkBytes(expandedBytes + utf8LengthAfter(prefix, lastUnit));
    } else if (hasDoctype && kind === "open") {
      // Earlier attributes may expand or normalize. Treat this as a
      // terminal prefix so defaults are never inserted into a partial tag.
      const prepared = entities.prepare(prefix, position, {
        precedingBytes: expandedBytes,
        entityMarkup,
        deferMalformedAttribute: true,
        terminalAttributeFault: { limitFailure: error },
      });
      if (prepared.error !== error) throw prepared.error;
      if (sourceLocations === false) return;
      throw new ResourceLimitError(error.message, {
        ...error,
        ...position.at(prepared.text, prepared.text.length),
      });
    }
  }

  function checkBytes(observed) {
    if (observed > limit)
      throw new ResourceLimitError(expandedByteMessage, {
        resource: "maxExpandedXmlBytes",
        limit,
        observed,
      });
  }

  function publish(token, authoredPosition) {
    if (trackOrigins) {
      token = {
        ...token,
        authoredPosition,
        preparedPosition: position.copy(),
      };
    }
    if (token.kind !== "openPrefix" && token.text) position.advance(token.text);
    return token;
  }

  function* readReplacement(text, authoredPosition, final = false) {
    for (const token of replacement.read(text, final))
      yield publish(token, authoredPosition);
  }

  // Both the completed prefix and all privately validated spans pass through
  // the same tag preparation, byte frontier and cooperative checkpoints.
  function* readEntity(entity, authoredPosition) {
    let work = 0;
    let consumed = 0;
    let nextUse = 0;
    const chargeBefore = (end) => {
      while (entity.nestedUses?.[nextUse]?.offset < end) {
        check?.();
        entities.chargeNestedReferences(entity.nestedUses[nextUse++].count);
      }
    };
    yield entityBoundary;
    for (
      let span = entity;
      span;
      span = span === entity ? entity.discarded : span.next
    ) {
      const discarded = span !== entity;
      if (discarded)
        yield {
          kind: "discardedEntity",
          owner: span.owner,
          error: entity.boundaryFailure ? entity.failure : undefined,
        };
      const lexical = new XmlChunkTokens({
        ...limits,
        position,
        check,
        reportMalformedOpen: () => true,
        markupPosition: () => position,
        checkLimitPrefix: (kind, prefix, error) =>
          checkLimitPrefix(kind, prefix, error, true),
      });
      let start = 0;
      for (let index = 0; index <= span.breaks.length; index++) {
        const end = span.breaks[index] ?? span.text.length;
        chargeBefore(consumed + 1);
        if (end === start) continue;
        for (const token of lexical.read(span.text.slice(start, end))) {
          check?.();
          // Use replacement spelling here. Defaults and normalization can
          // change the prepared length but never the order of references.
          consumed += token.text.length;
          chargeBefore(consumed);
          if (token.kind === "malformedOpen") {
            const failed = prepareMalformedXmlOpen(token, {
              position,
              precedingBytes: expandedBytes,
              maxExpandedXmlBytes: limit,
              entities,
              entityMarkup: true,
            });
            yield publish({ ...failed, eolNormalized: true }, authoredPosition);
            throw failed.error;
          }
          const text =
            token.kind === "open"
              ? entities.prepare(token.text, position, {
                  precedingBytes: expandedBytes,
                  precedingUnit: lastUnit,
                  deferMalformedAttribute: true,
                  entityMarkup: true,
                  openingToken: token,
                })
              : token.text;
          if (typeof text !== "string") {
            yield publish({ ...text, eolNormalized: true }, authoredPosition);
            throw text.error;
          }
          const observed = expandedBytes + utf8LengthAfter(text, lastUnit);
          if (observed > limit && token.kind === "text") {
            // A later overrun must not mask a definitive in-budget XML
            // error. The encoder reads only whole scalars within the frontier.
            const { read } = new TextEncoder().encodeInto(
              text,
              new Uint8Array(limit - expandedBytes),
            );
            if (read) {
              if (!discarded) yield { kind: "discardedEntity" };
              yield {
                kind: "text",
                text: text.slice(0, read),
                eolNormalized: true,
              };
            }
          }
          checkBytes(observed);
          expandedBytes = observed;
          lastUnit = text.charCodeAt(text.length - 1);
          yield publish(
            { ...token, text, eolNormalized: true },
            authoredPosition,
          );
          if (cooperative && limits.admitsParameterEntities && ++work === 256) {
            work = 0;
            yield xmlPreparationCheckpoint;
          }
        }
        yield entityBoundary;
        start = end;
      }
      // A pending reference failure is not EOF. An incomplete opening in
      // its discarded prefix must not replace the known terminal fault.
      if (!discarded)
        for (const token of lexical.read("", true))
          yield publish({ ...token, eolNormalized: true }, authoredPosition);
    }
    chargeBefore(Infinity);
    if (entity.failure) throw entity.failure;
  }

  function* prepareDoctype(doctype, lineBytes) {
    const partial = expandedBytes + lineBytes > limit;
    if (partial) {
      // Only the prefix through the first excess line can contain an
      // earlier fault. It may end inside a declaration, even in one chunk.
      const lines = /[\r\n]/gu;
      let bytes = expandedBytes;
      while (lines.test(doctype)) {
        if (++bytes > limit) {
          doctype = doctype.slice(0, lines.lastIndex);
          break;
        }
      }
    }
    const steps = xmlEntityPreparationSteps(doctype, configuration, {
      precedingBytes: expandedBytes + lineBytes,
      partial,
      check,
      doctypePosition: position,
    });
    try {
      for (;;) {
        const step = steps.next();
        if (step.done) {
          if (partial) checkBytes(limit + 1);
          return step.value;
        }
        if (cooperative) yield xmlPreparationCheckpoint;
      }
    } finally {
      steps.return();
    }
  }

  return function* read(chunk, final = false) {
    const textChunk = typeof chunk === "string" ? chunk : (chunk?.text ?? "");
    for (const token of entityText.read(
      authored.read(textChunk, final),
      final,
    )) {
      check?.();
      const { kind, authoredPosition } = token;
      let preparedKind = kind;
      let { text } = token;
      if (kind === "textBoundary") {
        if (!replacement?.hasPendingMarkup()) yield token;
        continue;
      }
      if (kind === "malformedOpen") {
        text = prepareMalformedXmlOpen(token, {
          position,
          precedingBytes: expandedBytes,
          maxExpandedXmlBytes: limit,
          entities,
        });
      } else if (kind === "doctype") {
        if (!beforeRoot || hasDoctype) throw invalidDoctype(position);
        hasDoctype = true;
        const doctype = text;
        // Keep authored line boundaries. Everything else in the DTD is removed.
        text = doctype.replace(/[^\r\n]/gu, "");
        entities = yield* prepareDoctype(doctype, text.length);
        preparedKind = "text";
      } else {
        if (
          hasDoctype &&
          kind === "instruction" &&
          xmlDeclarationStart.test(text)
        )
          throw new XmlReadError(
            "The XML declaration must start the document",
            position,
          );
        if (kind === "open") beforeRoot = false;
        if (hasDoctype && kind === "text") {
          const name = generalEntity.exec(text)?.[1];
          if (name && !isBuiltInXmlReference(name)) {
            yield* readEntity(
              entities.prepareContentReference(name, position),
              authoredPosition,
            );
            continue;
          }
        }
        if (hasDoctype || (resolveUndeclaredReferences && text.includes("&"))) {
          text = entities.prepare(text, position, {
            precedingBytes: expandedBytes,
            precedingUnit: lastUnit,
            openingToken: kind === "open" ? token : undefined,
            deferMalformedAttribute:
              kind === "open" && !replacement?.hasPendingMarkup(),
          });
        }
      }

      if (typeof text !== "string") {
        if (replacement) yield* readReplacement(text.text, authoredPosition);
        yield publish(text, authoredPosition);
        throw text.error;
      }
      expandedBytes += utf8LengthAfter(text, lastUnit);
      checkBytes(expandedBytes);
      if (!text) continue;
      lastUnit = text.charCodeAt(text.length - 1);
      if (!replacement && preparedKind === "text" && text.includes("<"))
        replacement = new XmlChunkTokens({ ...limits, position });
      if (replacement) yield* readReplacement(text, authoredPosition);
      else
        yield publish(
          text === token.text && preparedKind === kind
            ? token
            : { ...token, kind: preparedKind, text },
          authoredPosition,
        );
    }
    const pendingBytes = authored.pendingExpandedBytes(hasDoctype);
    if (expandedBytes + pendingBytes > limit) {
      const pending = authored.pendingDoctype();
      if (pending) yield* prepareDoctype(pending, pendingBytes);
    }
    checkBytes(
      expandedBytes +
        pendingBytes +
        entityText.pendingExpandedBytes(entities?.longestEntityName ?? 0),
    );
    if (final && replacement) yield* readReplacement("", undefined, true);
    if (typeof chunk !== "string" && chunk?.failure) throw chunk.failure.cause;
  };
}
