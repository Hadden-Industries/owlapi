// The Turtle 1.2 and TriG 1.2 grammars, which with the lexer's line mode also
// read N-Triples 1.2 and N-Quads 1.2, emitting RDF/JS quads through the
// stream interface that the N3 syntax adapter uses.
//
// Quads are emitted as soon as the grammar completes them, in the order the
// N3.js parser used: the triples inside a blank node property list, collection
// or reified triple come before the triple that contains it, and an annotated
// triple comes before its reifiers. Error messages and their tokens follow
// N3.js too, so diagnostics and source locations do not change. The grammar
// itself is project-authored from the W3C grammars and departs from N3.js where
// N3.js does not follow them: see docs/plans/2026-12-08-fewer-runtime-dependencies.md.
import { ResourceLimitError } from "../../../io/errors.js";
import { isAbsoluteIri, TurtleBaseIri } from "./turtleBaseIri.js";
import { TurtleLexer } from "./turtleLexer.js";
import { createRdfDocumentIdentifier } from "../../rdfjs/environment.js";
import { withDocumentBlankNodeName } from "../../rdfjs/dataModel.js";

// A synchronous listener can reject a quad while its grammar production
// still owns the current token. Unwind just that production, preserving
// the listener's original error and preventing lookahead or allocations.
const stopCurrentToken = new Error("RDF parser stopped during emission");

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const RDF_LANG_STRING = `${RDF}langString`;
const RDF_DIR_LANG_STRING = `${RDF}dirLangString`;
const SUPPORTED_VERSIONS = new Set(["1.2", "1.2-basic", "1.1"]);
const MAX_TRIPLE_TERM_DEPTH = 1024;
const MAX_MESSAGE_LENGTH = 200;

// What the next token may be.
const STATEMENT = 0;
const PREFIX_NAME = 1;
const PREFIX_IRI = 2;
const BASE_IRI = 3;
const VERSION = 4;
const DIRECTIVE_END = 5;
const GRAPH_LABEL = 6;
const GRAPH_OPEN = 7;
const SUBJECT_NEXT = 8; // a predicate, or "{" after a graph label
const VERB = 9;
const VERB_OR_END = 10; // after ";"
const OPTIONAL_VERB = 11; // after a blank node property list or reified triple subject
const OBJECT = 12;
const LITERAL_SUFFIX = 13;
const DIRECTION = 14;
const AFTER_OBJECT = 15;
const LIST_ITEM = 16;
const BLANK_HEAD = 17;
const ANON_END = 18;
const INNER_SUBJECT = 19;
const REIFIED_END = 20;
const REIFIER = 21;
const REIFIED_CLOSE = 22;
const TRIPLE_TERM_END = 23;
const ANNOTATION = 24;
const ANNOTATION_REIFIER = 25;
const ANNOTATION_AFTER_REIFIER = 26;
const QUAD_END = 27;
const DONE = 28;

// Nested constructs.
const BLANK = 1; // "[" predicateObjectList "]"
const LIST = 2; // "(" object* ")"
const REIFIED = 3; // "<<" ... ">>"
const TRIPLE_TERM = 4; // "<<(" ... ")>>"
const ANNOTATION_BLOCK = 5; // "{|" predicateObjectList "|}"

// The position of a nested construct.
const AS_SUBJECT = 1;
const AS_OBJECT = 2;
const AS_ITEM = 3;
const AS_INNER_SUBJECT = 4;
const AS_INNER_OBJECT = 5;
const AS_GRAPH = 6;
const AS_REIFIER = 7;
const AS_ANNOTATION_REIFIER = 8;

class Frame {
  constructor(kind, role, subject, predicate, object) {
    this.kind = kind;
    this.role = role;
    // The enclosing triple, restored when the construct ends.
    this.subject = subject;
    this.predicate = predicate;
    this.object = object;
    // The blank node of a property list, or the list node of a list item.
    this.node = null;
    // The first and last list nodes of a collection.
    this.head = null;
    this.tail = null;
    // The explicit reifier of a reified triple.
    this.reifier = null;
    // The triple term of the triple that an annotation block annotates.
    this.tripleTerm = null;
  }
}

const termText = (term) => {
  const pending = [term];
  let text = "";
  while (pending.length && text.length < MAX_MESSAGE_LENGTH) {
    const next = pending.pop();
    if (next?.termType === "Quad") {
      pending.push(
        " )>>",
        next.object,
        " ",
        next.predicate,
        " ",
        next.subject,
        "<<( ",
      );
    } else {
      const value = typeof next === "string" ? next : String(next?.value);
      if (next?.termType === "BlankNode")
        text += "_:".slice(0, MAX_MESSAGE_LENGTH - text.length);
      text += value.slice(0, MAX_MESSAGE_LENGTH - text.length);
    }
  }
  return text;
};

/** The format family of a format name, as N3.js read it from the last word. */
const formatFamily = (format) => {
  const name =
    typeof format === "string"
      ? (/(?:^|\W)(\w*)$/u.exec(format)?.[1] ?? "").toLowerCase()
      : "";
  if (name.includes("turtle")) return "turtle";
  if (name.includes("trig")) return "trig";
  if (name.includes("triple")) return "ntriples";
  if (name.includes("quad")) return "nquads";
  throw new TypeError(`Unsupported RDF syntax format: ${String(format)}`);
};

/**
 * Parses Turtle, TriG, N-Triples or N-Quads text written in chunks into
 * RDF/JS quads, emitting "data", "prefix", "error" and "end" events.
 */
export class TurtleStreamParser {
  destroyed = false;
  #listeners = new Map();
  #input = new Map();
  #factory;
  #trig;
  #lineMode;
  #quads;
  #base;
  #baseDeclared = false;
  #prefixes = new Map();
  #blankPrefix;
  #authoredBlankNodes;
  // Only the private Java traversal records generated nodes at creation.
  // Its collection reader finishes a nested operand before linking it.
  #onBlankAllocation;
  #generatedBlankNodes = 0;
  #maxBlankNodes;
  #maxNestingDepth;
  #maxTokenLength;
  #version = "1.2";
  #state = STATEMENT;
  #stack = [];
  // The innermost open construct, or null at the statement level.
  #top = null;
  #tripleDepth = 0;
  #subject = null;
  #predicate = null;
  #object = null;
  #graph = null;
  #inGraph = false;
  #graphLabel = null;
  #literalValue = "";
  #literalLanguage = "";
  #literalInList = false;
  #anonRole = 0;
  #reifier = null;
  #tripleTerm = null;
  #sparqlDirective = false;
  #prefixName = "";
  #previousToken = undefined;
  #ended = false;
  #rdfFirst;
  #rdfRest;
  #rdfNil;
  #rdfType;
  #rdfReifies;
  #defaultGraph;

  constructor({
    baseIRI = "",
    factory,
    format,
    lexer,
    maxBlankNodes = Infinity,
    maxTokenLength = Infinity,
    maxTurtleNestingDepth = Infinity,
    onBlankAllocation,
  } = {}) {
    if (!factory) throw new TypeError("An RDF/JS data factory is required");
    const family = formatFamily(format);
    this.#trig = family === "trig";
    this.#lineMode = family === "ntriples" || family === "nquads";
    this.#quads = family === "nquads";
    this.#maxBlankNodes = maxBlankNodes;
    this.#onBlankAllocation = onBlankAllocation;
    if (maxBlankNodes !== Infinity) this.#authoredBlankNodes = new Map();
    this.#maxNestingDepth = maxTurtleNestingDepth;
    this.#maxTokenLength = maxTokenLength;
    this.#factory = factory;
    if (!this.#lineMode) this.#base = new TurtleBaseIri(baseIRI);
    this.#rdfFirst = factory.namedNode(`${RDF}first`);
    this.#rdfRest = factory.namedNode(`${RDF}rest`);
    this.#rdfNil = factory.namedNode(`${RDF}nil`);
    this.#rdfType = factory.namedNode(`${RDF}type`);
    this.#rdfReifies = factory.namedNode(`${RDF}reifies`);
    this.#defaultGraph = factory.defaultGraph();
    const input = {
      on: (event, listener) => {
        this.#input.set(event, listener);
        return input;
      },
    };
    (lexer ?? new TurtleLexer({ lineMode: this.#lineMode })).tokenize(
      input,
      (error, token) => {
        if (this.destroyed) return;
        if (error) {
          this.destroy(error);
          return;
        }
        try {
          if (this.#lineMode && this.#previousToken && token.type !== "eof") {
            const sameLine = token.line === this.#previousToken.line;
            if (sameLine && this.#state === STATEMENT)
              throw this.#error(
                "Expected a physical line break after the statement",
                token,
              );
            if (!sameLine && this.#state !== STATEMENT)
              throw this.#error(
                "A statement cannot cross physical lines",
                token,
              );
          }
          if (
            this.#version === "1.1" &&
            ["dircode", "<<", "<<(", "~", "{|"].includes(token.type)
          )
            throw this.#error(
              "This token requires RDF syntax version 1.2",
              token,
            );
          this.#read(token);
          this.#previousToken = token;
        } catch (cause) {
          if (cause !== stopCurrentToken) this.destroy(cause);
        }
      },
    );
  }

  /** Materialize the final declared base once for ontology header selection. */
  get documentBaseIRI() {
    return this.#baseDeclared ? this.#base.value : undefined;
  }

  on(event, listener) {
    this.#listeners.set(event, [
      ...(this.#listeners.get(event) ?? []),
      listener,
    ]);
    return this;
  }

  once(event, listener) {
    const wrapper = (...values) => {
      this.removeListener(event, wrapper);
      listener(...values);
    };
    return this.on(event, wrapper);
  }

  removeListener(event, listener) {
    const listeners = this.#listeners.get(event);
    if (listeners)
      this.#listeners.set(
        event,
        listeners.filter((entry) => entry !== listener),
      );
    return this;
  }

  // Listener lists are replaced rather than changed, so an event reaches the
  // listeners registered when it was emitted.
  #emitEvent(event, ...values) {
    const listeners = this.#listeners.get(event);
    if (listeners) for (const listener of listeners) listener(...values);
  }

  // The parser never applies backpressure: it emits each chunk's quads
  // synchronously, so callers need not wait for a drain event.
  write(chunk) {
    if (!this.destroyed && !this.#ended) this.#input.get("data")?.(chunk);
    return true;
  }

  end() {
    if (!this.destroyed && !this.#ended) this.#input.get("end")?.();
  }

  destroy(error) {
    if (this.destroyed) return;
    this.destroyed = true;
    if (error) this.#emitEvent("error", error);
  }

  #error(message, token) {
    const suffix = ` on line ${token.line}.`;
    const text =
      message.length + suffix.length > MAX_MESSAGE_LENGTH
        ? `${message.slice(0, MAX_MESSAGE_LENGTH - 1 - suffix.length)}\u{2026}`
        : message;
    const error = new Error(text + suffix);
    error.context = {
      token,
      line: token.line,
      previousToken: this.#previousToken,
    };
    return error;
  }

  #read(token) {
    switch (this.#state) {
      case STATEMENT:
        return this.#readStatement(token);
      case PREFIX_NAME:
        if (token.type !== "prefix")
          throw this.#error("Expected prefix to follow @prefix", token);
        this.#prefixName = token.value;
        this.#state = PREFIX_IRI;
        return undefined;
      case PREFIX_IRI:
        return this.#readPrefixIri(token);
      case BASE_IRI: {
        if (
          token.type !== "IRI" ||
          !this.#base.replace(token.value, (bytes) =>
            this.#admitIri(bytes, "baseIRI"),
          )
        )
          throw this.#error(
            "Expected valid IRI to follow base declaration",
            token,
          );
        this.#baseDeclared = true;
        this.#state = this.#sparqlDirective ? STATEMENT : DIRECTIVE_END;
        return undefined;
      }
      case VERSION:
        return this.#readVersion(token);
      case DIRECTIVE_END:
        if (token.type !== ".")
          throw this.#error("Expected declaration to end with a dot", token);
        this.#state = STATEMENT;
        return undefined;
      case GRAPH_LABEL:
        return this.#readGraphLabel(token);
      case GRAPH_OPEN:
        if (token.type !== "{")
          throw this.#error(`Expected graph but got ${token.type}`, token);
        this.#openGraph(this.#graphLabel);
        return undefined;
      case SUBJECT_NEXT:
        if (
          token.type === "{" &&
          this.#trig &&
          !this.#inGraph &&
          this.#stack.length === 0
        ) {
          this.#openGraph(this.#subject);
          return undefined;
        }
        return this.#readVerb(token);
      case VERB:
        return this.#readVerb(token);
      case VERB_OR_END:
        if (token.type === ";" || this.#terminate(token, false))
          return undefined;
        return this.#readVerb(token);
      case OPTIONAL_VERB:
        if (this.#terminate(token, false)) return undefined;
        return this.#readVerb(token);
      case OBJECT:
        return this.#readObject(token);
      case LITERAL_SUFFIX:
        return this.#readLiteralSuffix(token);
      case DIRECTION:
        if (token.type === "dircode") {
          this.#completeLiteral(
            this.#factory.literal(this.#literalValue, {
              language: this.#literalLanguage,
              direction: token.value,
            }),
          );
          return undefined;
        }
        this.#completeLiteral(
          this.#factory.literal(this.#literalValue, this.#literalLanguage),
        );
        return this.#read(token);
      case AFTER_OBJECT:
        return this.#readAfterObject(token);
      case LIST_ITEM:
        return this.#readListItem(token);
      case BLANK_HEAD:
        if (token.type === "]") {
          this.#closeBlank(true);
          return undefined;
        }
        return this.#readVerb(token);
      case ANON_END:
        return this.#readAnonEnd(token);
      case INNER_SUBJECT:
        return this.#readInnerSubject(token);
      case REIFIED_END:
        if (token.type === "~") {
          this.#state = REIFIER;
          return undefined;
        }
        return this.#readReifiedClose(token);
      case REIFIER:
        return this.#readReifier(token);
      case REIFIED_CLOSE:
        return this.#readReifiedClose(token);
      case TRIPLE_TERM_END:
        return this.#readTripleTermEnd(token);
      case ANNOTATION:
        return this.#readAnnotation(token);
      case ANNOTATION_REIFIER:
        switch (token.type) {
          case "IRI":
          case "prefixed":
          case "blank":
            this.#reifier = this.#entity(token);
            this.#state = ANNOTATION_AFTER_REIFIER;
            return undefined;
          case "[":
            this.#anonRole = AS_ANNOTATION_REIFIER;
            this.#state = ANON_END;
            return undefined;
          case "(":
          case "<<":
          case "<<(":
            throw this.#error(
              "Unexpected compound expression in annotation reifier",
              token,
            );
          default:
            this.#reifier = this.#fresh();
            this.#state = ANNOTATION_AFTER_REIFIER;
            return this.#read(token);
        }
      case ANNOTATION_AFTER_REIFIER: {
        const reifier = this.#reifier;
        this.#reifier = null;
        if (token.type === "{|") {
          this.#openAnnotationBlock(reifier);
          return undefined;
        }
        this.#emitReifies(reifier);
        this.#state = ANNOTATION;
        return this.#read(token);
      }
      case QUAD_END:
        if (token.type !== ".")
          throw this.#error("Expected dot to follow quad", token);
        this.#subject = this.#predicate = this.#object = null;
        this.#state = STATEMENT;
        return undefined;
      default:
        throw this.#error(
          `Unexpected ${token.type} after the end of the document`,
          token,
        );
    }
  }

  // ### Statements and directives

  #readStatement(token) {
    switch (token.type) {
      case "eof":
        if (this.#inGraph) throw this.#error("Unclosed graph", token);
        this.#state = DONE;
        this.#finish();
        return;
      case "@prefix":
      case "PREFIX":
        if (this.#inGraph) break;
        this.#sparqlDirective = token.type === "PREFIX";
        this.#state = PREFIX_NAME;
        return;
      case "@base":
      case "BASE":
        if (this.#inGraph) break;
        this.#sparqlDirective = token.type === "BASE";
        this.#state = BASE_IRI;
        return;
      case "@version":
      case "VERSION":
        if (this.#inGraph) break;
        this.#sparqlDirective = token.type === "VERSION";
        this.#state = VERSION;
        return;
      case "{":
        if (!this.#trig || this.#inGraph)
          throw this.#error("Unexpected graph", token);
        this.#openGraph(null);
        return;
      case "}":
        if (!this.#inGraph)
          throw this.#error("Unexpected graph closing", token);
        this.#closeGraph();
        return;
      case "GRAPH":
        if (!this.#trig || this.#inGraph) break;
        this.#state = GRAPH_LABEL;
        return;
      case "[": {
        const frame = this.#push(BLANK, AS_SUBJECT);
        frame.node = this.#subject = this.#fresh();
        this.#predicate = null;
        this.#state = BLANK_HEAD;
        return;
      }
      case "(":
        this.#push(LIST, AS_SUBJECT);
        this.#state = LIST_ITEM;
        return;
      case "<<":
        this.#enterTriple(REIFIED, AS_SUBJECT, token);
        return;
      case "<<(":
        throw this.#error("Disallowed triple term as subject", token);
      case "literal":
        throw this.#error("Unexpected literal", token);
      case "IRI":
      case "prefixed":
      case "blank":
        this.#subject = this.#entity(token);
        this.#predicate = null;
        this.#state = SUBJECT_NEXT;
        return;
      default:
    }
    throw this.#error(`Expected entity but got ${token.type}`, token);
  }

  #readPrefixIri(token) {
    if (token.type !== "IRI")
      throw this.#error(
        `Expected IRI to follow prefix "${this.#prefixName.slice(0, MAX_MESSAGE_LENGTH)}:"`,
        token,
      );
    const value = this.#base.resolvePrefix(token.value, (bytes) =>
      this.#admitIri(bytes, "prefixIRI"),
    );
    if (value === null) throw this.#error("Invalid IRI", token);
    const namespace = this.#factory.namedNode(value);
    this.#prefixes.set(this.#prefixName, namespace.value);
    this.#emitEvent("prefix", this.#prefixName, namespace);
    this.#state = this.#sparqlDirective ? STATEMENT : DIRECTIVE_END;
  }

  #admitIri(observed, tokenType) {
    if (observed > this.#maxTokenLength)
      throw new ResourceLimitError(
        "The resolved RDF directive IRI exceeded the token byte limit",
        {
          resource: "maxTokenLength",
          limit: this.#maxTokenLength,
          observed,
          tokenType,
        },
      );
  }

  #readVersion(token) {
    if (token.type !== "literal")
      throw this.#error(
        "Expected literal to follow version declaration",
        token,
      );
    if (token.prefix !== "" || token.tripleQuoted)
      throw this.#error("Version declarations must use single quotes", token);
    if (!SUPPORTED_VERSIONS.has(token.value))
      throw this.#error(
        `Detected unsupported version: "${token.value.slice(0, MAX_MESSAGE_LENGTH)}"`,
        token,
      );
    this.#version = token.value;
    this.#state = this.#sparqlDirective ? STATEMENT : DIRECTIVE_END;
  }

  #readGraphLabel(token) {
    switch (token.type) {
      case "IRI":
      case "prefixed":
      case "blank":
        this.#graphLabel = this.#entity(token);
        this.#state = GRAPH_OPEN;
        return;
      case "[":
        this.#anonRole = AS_GRAPH;
        this.#state = ANON_END;
        return;
      default:
        throw this.#error("Invalid graph label", token);
    }
  }

  #openGraph(label) {
    this.#inGraph = true;
    this.#graph = label;
    this.#subject = this.#predicate = this.#object = null;
    this.#state = STATEMENT;
  }

  #closeGraph() {
    this.#inGraph = false;
    this.#graph = null;
    this.#state = STATEMENT;
  }

  /**
   * End a predicate-object list at a token that closes its construct: "." or,
   * in a graph, "}" for a statement; "]" for a blank node property list; "|}"
   * for an annotation block. Optionally emit the pending triple first.
   */
  #terminate(token, emitPending) {
    const top = this.#top;
    const type = token.type;
    if (top === null) {
      if (type !== "." && (type !== "}" || !this.#inGraph)) return false;
      if (emitPending) this.#emitTriple();
      this.#subject = this.#predicate = this.#object = null;
      if (type === "}") this.#closeGraph();
      else this.#state = STATEMENT;
      return true;
    }
    if (top.kind === BLANK && type === "]") {
      if (emitPending) this.#emitTriple();
      this.#closeBlank(false);
      return true;
    }
    if (top.kind === ANNOTATION_BLOCK && type === "|}") {
      if (emitPending) this.#emitTriple();
      const frame = this.#pop();
      this.#tripleTerm = frame.tripleTerm;
      this.#state = ANNOTATION;
      return true;
    }
    return false;
  }

  // ### Triples

  #readVerb(token) {
    switch (token.type) {
      case "abbreviation":
        this.#predicate = this.#rdfType;
        this.#state = OBJECT;
        return;
      case "IRI":
      case "prefixed":
        this.#predicate = this.#entity(token);
        this.#state = OBJECT;
        return;
      case "blank":
      case "[":
        throw this.#error("Disallowed blank node as predicate", token);
      case "literal":
        throw this.#error("Unexpected literal", token);
      case ";":
        throw this.#error("Expected predicate but got ;", token);
      case "|}":
        throw this.#error(
          this.#top?.kind === ANNOTATION_BLOCK
            ? "Annotation block can not be empty"
            : "Unexpected annotation syntax closing",
          token,
        );
      case ".":
      case "]":
      case "}":
        throw this.#error(`Unexpected ${token.type}`, token);
      default:
        throw this.#error(`Expected entity but got ${token.type}`, token);
    }
  }

  #readObject(token) {
    const top = this.#top;
    const kind = top === null ? 0 : top.kind;
    const inner = kind === REIFIED || kind === TRIPLE_TERM;
    switch (token.type) {
      case "IRI":
      case "prefixed":
      case "blank":
        this.#object = this.#entity(token);
        this.#afterObject();
        return;
      case "literal":
        if (token.prefix !== "") {
          this.#object = this.#factory.literal(
            token.value,
            this.#factory.namedNode(token.prefix),
          );
          this.#afterObject();
          return;
        }
        this.#literalValue = token.value;
        this.#literalInList = false;
        this.#state = LITERAL_SUFFIX;
        return;
      case "[": {
        if (inner) {
          this.#anonRole = AS_INNER_OBJECT;
          this.#state = ANON_END;
          return;
        }
        const frame = this.#push(BLANK, AS_OBJECT);
        frame.node = this.#subject = this.#fresh();
        this.#predicate = null;
        this.#state = BLANK_HEAD;
        return;
      }
      case "(":
        if (inner) throw this.#error(this.#listMessage(kind), token);
        this.#push(LIST, AS_OBJECT);
        this.#state = LIST_ITEM;
        return;
      case "<<":
        if (kind === TRIPLE_TERM)
          throw this.#error("Disallowed reified triple in triple term", token);
        this.#enterTriple(REIFIED, inner ? AS_INNER_OBJECT : AS_OBJECT, token);
        return;
      case "<<(":
        this.#enterTriple(
          TRIPLE_TERM,
          inner ? AS_INNER_OBJECT : AS_OBJECT,
          token,
        );
        return;
      default:
        throw this.#error(`Expected entity but got ${token.type}`, token);
    }
  }

  #readLiteralSuffix(token) {
    switch (token.type) {
      case "langcode":
        if (token.value.split("-").some((subtag) => subtag.length > 8))
          throw this.#error(
            "Detected language tag with subtag longer than 8 characters",
            token,
          );
        this.#literalLanguage = token.value;
        this.#state = DIRECTION;
        return;
      case "type":
      case "typeIRI": {
        const datatype = this.#entity(token);
        if (
          datatype.value === RDF_LANG_STRING ||
          datatype.value === RDF_DIR_LANG_STRING
        )
          throw this.#error(
            "Detected illegal (directional) languaged-tagged string with explicit datatype",
            token,
          );
        this.#completeLiteral(
          this.#factory.literal(this.#literalValue, datatype),
        );
        return;
      }
      default:
        this.#completeLiteral(this.#factory.literal(this.#literalValue));
        this.#read(token);
    }
  }

  #completeLiteral(literal) {
    if (this.#literalInList) {
      this.#emit(this.#top.tail, this.#rdfFirst, literal);
      this.#state = LIST_ITEM;
    } else {
      this.#object = literal;
      this.#afterObject();
    }
  }

  #afterObject() {
    const top = this.#top;
    if (top === null) this.#state = AFTER_OBJECT;
    else if (top.kind === REIFIED) this.#state = REIFIED_END;
    else if (top.kind === TRIPLE_TERM) this.#state = TRIPLE_TERM_END;
    else this.#state = AFTER_OBJECT;
  }

  #readAfterObject(token) {
    switch (token.type) {
      case ",":
        this.#emitTriple();
        this.#state = OBJECT;
        return;
      case ";":
        this.#emitTriple();
        this.#state = VERB_OR_END;
        return;
      case "~":
        this.#emitTriple();
        this.#tripleTerm = null;
        this.#state = ANNOTATION_REIFIER;
        return;
      case "{|":
        this.#emitTriple();
        this.#tripleTerm = null;
        this.#openAnnotationBlock();
        return;
      case "|}":
        if (this.#terminate(token, true)) return;
        throw this.#error("Unexpected annotation syntax closing", token);
      default:
        if (this.#terminate(token, true)) return;
        if (this.#quads && this.#stack.length === 0) {
          // An N-Quads statement names its graph after the object.
          if (token.type !== "IRI" && token.type !== "blank")
            throw this.#error(
              "Expected an IRI or blank node as graph label",
              token,
            );
          const graph = this.#entity(token);
          this.#emit(this.#subject, this.#predicate, this.#object, graph);
          this.#state = QUAD_END;
          return;
        }
        throw this.#error(
          `Expected punctuation to follow "${termText(this.#object)}"`,
          token,
        );
    }
  }

  // ### Blank node property lists

  #closeBlank(empty) {
    const frame = this.#pop();
    switch (frame.role) {
      case AS_SUBJECT:
        this.#subject = frame.node;
        this.#predicate = null;
        this.#state = empty ? SUBJECT_NEXT : OPTIONAL_VERB;
        return;
      case AS_OBJECT:
        this.#object = frame.node;
        this.#afterObject();
        return;
      default:
        // The enclosing list cannot advance its tail while this item is open.
        if (this.#onBlankAllocation)
          this.#emit(this.#top.tail, this.#rdfFirst, frame.node);
        this.#state = LIST_ITEM;
    }
  }

  /** The end of "[]" where only an anonymous blank node may appear. */
  #readAnonEnd(token) {
    if (token.type !== "]") {
      const kind = this.#top?.kind;
      throw this.#error(
        this.#anonRole === AS_GRAPH
          ? "Invalid graph label"
          : this.#anonRole === AS_ANNOTATION_REIFIER
            ? "Unexpected compound expression in annotation reifier"
            : `Unexpected compound blank node expression in ${kind === TRIPLE_TERM ? "triple term" : "reified triple"}`,
        token,
      );
    }
    const node = this.#fresh();
    switch (this.#anonRole) {
      case AS_INNER_SUBJECT:
        this.#subject = node;
        this.#state = VERB;
        return;
      case AS_INNER_OBJECT:
        this.#object = node;
        this.#afterObject();
        return;
      case AS_GRAPH:
        this.#graphLabel = node;
        this.#state = GRAPH_OPEN;
        return;
      case AS_REIFIER:
        this.#top.reifier = node;
        this.#state = REIFIED_CLOSE;
        return;
      default:
        this.#reifier = node;
        this.#state = ANNOTATION_AFTER_REIFIER;
    }
  }

  // ### Collections

  #readListItem(token) {
    const list = this.#top;
    switch (token.type) {
      case ")":
        this.#closeList();
        return;
      case "IRI":
      case "prefixed":
      case "blank": {
        const item = this.#entity(token);
        this.#emit(this.#startItem(list), this.#rdfFirst, item);
        return;
      }
      case "literal": {
        const node = this.#startItem(list);
        if (token.prefix !== "") {
          this.#emit(
            node,
            this.#rdfFirst,
            this.#factory.literal(
              token.value,
              this.#factory.namedNode(token.prefix),
            ),
          );
          return;
        }
        this.#literalValue = token.value;
        this.#literalInList = true;
        this.#state = LITERAL_SUFFIX;
        return;
      }
      case "[": {
        const frame = this.#push(BLANK, AS_ITEM);
        const node = this.#startItem(list);
        const blank = this.#fresh();
        if (!this.#onBlankAllocation) this.#emit(node, this.#rdfFirst, blank);
        frame.node = this.#subject = blank;
        this.#predicate = null;
        this.#state = BLANK_HEAD;
        return;
      }
      case "(": {
        const frame = this.#push(LIST, AS_ITEM);
        frame.node = this.#startItem(list);
        return;
      }
      case "<<":
      case "<<(": {
        const frame = this.#enterTriple(
          token.type === "<<" ? REIFIED : TRIPLE_TERM,
          AS_ITEM,
          token,
        );
        frame.node = this.#startItem(list);
        return;
      }
      default:
        throw this.#error(`Expected entity but got ${token.type}`, token);
    }
  }

  /** Add a list node for the next item of a collection. */
  #startItem(list) {
    const node = this.#fresh();
    if (list.tail === null) list.head = node;
    else this.#emit(list.tail, this.#rdfRest, node);
    list.tail = node;
    return node;
  }

  #closeList() {
    const frame = this.#pop();
    const value = frame.head ?? this.#rdfNil;
    // The ordinary N3 order links a nested list before closing its tail.
    if (frame.role === AS_ITEM && !this.#onBlankAllocation)
      this.#emit(frame.node, this.#rdfFirst, value);
    if (frame.tail !== null)
      this.#emit(frame.tail, this.#rdfRest, this.#rdfNil);
    switch (frame.role) {
      case AS_SUBJECT:
        this.#subject = value;
        this.#predicate = null;
        this.#state = VERB;
        return;
      case AS_OBJECT:
        this.#object = value;
        this.#afterObject();
        return;
      default:
        if (this.#onBlankAllocation)
          this.#emit(frame.node, this.#rdfFirst, value);
        this.#state = LIST_ITEM;
    }
  }

  #listMessage(kind) {
    return kind === TRIPLE_TERM
      ? "Unexpected list in triple term"
      : "Unexpected list in reified triple";
  }

  // ### Reified triples and triple terms

  #enterTriple(kind, role, token) {
    const frame = this.#push(kind, role, token);
    this.#subject = this.#predicate = this.#object = null;
    this.#state = INNER_SUBJECT;
    return frame;
  }

  #assertTripleDepth(token) {
    if (this.#tripleDepth >= MAX_TRIPLE_TERM_DEPTH)
      throw this.#error(
        `Triple terms nested deeper than ${MAX_TRIPLE_TERM_DEPTH} levels`,
        token,
      );
    this.#tripleDepth++;
  }

  #readInnerSubject(token) {
    const kind = this.#top.kind;
    switch (token.type) {
      case "IRI":
      case "prefixed":
      case "blank":
        this.#subject = this.#entity(token);
        this.#state = VERB;
        return;
      case "[":
        this.#anonRole = AS_INNER_SUBJECT;
        this.#state = ANON_END;
        return;
      case "<<":
        if (kind === TRIPLE_TERM)
          throw this.#error("Disallowed reified triple in triple term", token);
        this.#enterTriple(REIFIED, AS_INNER_SUBJECT, token);
        return;
      case "<<(":
        throw this.#error("Disallowed triple term as subject", token);
      case "(":
        throw this.#error(this.#listMessage(kind), token);
      case "literal":
        throw this.#error("Unexpected literal", token);
      default:
        throw this.#error(`Expected entity but got ${token.type}`, token);
    }
  }

  #readReifier(token) {
    switch (token.type) {
      case ">>":
        this.#closeReified();
        return;
      case "IRI":
      case "prefixed":
      case "blank":
        this.#top.reifier = this.#entity(token);
        this.#state = REIFIED_CLOSE;
        return;
      case "[":
        this.#anonRole = AS_REIFIER;
        this.#state = ANON_END;
        return;
      default:
        throw this.#error(`Expected entity but got ${token.type}`, token);
    }
  }

  #readReifiedClose(token) {
    if (token.type !== ">>")
      throw this.#error(`Expected >> but got ${token.type}`, token);
    this.#closeReified();
  }

  #closeReified() {
    const frame = this.#top;
    const reifier = frame.reifier ?? this.#fresh();
    this.#emit(
      reifier,
      this.#rdfReifies,
      this.#factory.quad(
        this.#subject,
        this.#predicate,
        this.#object,
        this.#defaultGraph,
      ),
    );
    this.#pop();
    this.#tripleDepth--;
    switch (frame.role) {
      case AS_SUBJECT:
        this.#subject = reifier;
        this.#predicate = null;
        this.#state = OPTIONAL_VERB;
        return;
      case AS_INNER_SUBJECT:
        this.#subject = reifier;
        this.#state = VERB;
        return;
      case AS_ITEM:
        this.#emit(frame.node, this.#rdfFirst, reifier);
        this.#state = LIST_ITEM;
        return;
      default:
        this.#object = reifier;
        this.#afterObject();
    }
  }

  #readTripleTermEnd(token) {
    if (token.type !== ")>>")
      throw this.#error(`Expected )>> but got ${token.type}`, token);
    const tripleTerm = this.#factory.quad(
      this.#subject,
      this.#predicate,
      this.#object,
      this.#defaultGraph,
    );
    const frame = this.#pop();
    this.#tripleDepth--;
    if (frame.role === AS_ITEM) {
      this.#emit(frame.node, this.#rdfFirst, tripleTerm);
      this.#state = LIST_ITEM;
      return;
    }
    this.#object = tripleTerm;
    this.#afterObject();
  }

  // ### Annotations

  /** After an annotated triple: more reifiers and annotation blocks, or punctuation. */
  #readAnnotation(token) {
    switch (token.type) {
      case "~":
        this.#state = ANNOTATION_REIFIER;
        return;
      case "{|":
        this.#openAnnotationBlock();
        return;
      case ",":
        this.#tripleTerm = null;
        this.#state = OBJECT;
        return;
      case ";":
        this.#tripleTerm = null;
        this.#state = VERB_OR_END;
        return;
      default:
        this.#tripleTerm = null;
        if (this.#terminate(token, false)) return;
        throw this.#error(
          `Expected punctuation to follow "${termText(this.#object)}"`,
          token,
        );
    }
  }

  /** Emit that a reifier reifies the annotated triple. */
  #emitReifies(reifier) {
    this.#tripleTerm ??= this.#factory.quad(
      this.#subject,
      this.#predicate,
      this.#object,
      this.#defaultGraph,
    );
    this.#emit(reifier, this.#rdfReifies, this.#tripleTerm);
  }

  #openAnnotationBlock(reifier) {
    const frame = this.#push(ANNOTATION_BLOCK, 0);
    reifier ??= this.#fresh();
    this.#emitReifies(reifier);
    frame.tripleTerm = this.#tripleTerm;
    this.#subject = reifier;
    this.#predicate = this.#object = this.#tripleTerm = null;
    this.#state = VERB;
  }

  // ### Terms and output

  #entity(token) {
    switch (token.type) {
      case "IRI":
      case "typeIRI": {
        // N-Triples and N-Quads have no base, so their IRIs must be absolute.
        const iri = this.#lineMode
          ? isAbsoluteIri(token.value)
            ? token.value
            : null
          : this.#base.resolve(token.value);
        if (iri === null) throw this.#error("Invalid IRI", token);
        return this.#factory.namedNode(iri);
      }
      case "prefixed":
      case "type": {
        const namespace = this.#prefixes.get(token.prefix);
        if (namespace === undefined)
          throw this.#error(
            `Undefined prefix "${token.prefix.slice(0, MAX_MESSAGE_LENGTH)}:"`,
            token,
          );
        return this.#factory.namedNode(namespace + token.value);
      }
      case "blank":
        return this.#authoredBlank(token.value);
      default:
        throw this.#error(`Expected entity but got ${token.type}`, token);
    }
  }

  #authoredBlank(label) {
    if (!this.#authoredBlankNodes)
      return this.#scopedBlank("a_" + label, label);
    let node = this.#authoredBlankNodes.get(label);
    if (node !== undefined) return node;
    this.#admitBlank();
    node = this.#scopedBlank("a_" + label, label);
    this.#authoredBlankNodes.set(label, node);
    return node;
  }

  #admitBlank() {
    if (!this.#authoredBlankNodes) return;
    const observed =
      this.#authoredBlankNodes.size + this.#generatedBlankNodes + 1;
    if (observed > this.#maxBlankNodes)
      throw new ResourceLimitError("The RDF blank-node limit was exceeded", {
        resource: "maxBlankNodes",
        limit: this.#maxBlankNodes,
        observed,
      });
  }

  #fresh() {
    this.#admitBlank();
    const ordinal = ++this.#generatedBlankNodes;
    const node = this.#scopedBlank(`g_${ordinal}`, `0${ordinal}`, true);
    this.#onBlankAllocation?.(node);
    return node;
  }

  #scopedBlank(localName, documentName, generated = false) {
    // Each parser allocates one opaque scope. Local names cannot cross it or
    // collide with the separately numbered anonymous nodes in this document.
    this.#blankPrefix ??= "doc_" + createRdfDocumentIdentifier() + "_";
    return withDocumentBlankNodeName(
      this.#factory.blankNode(this.#blankPrefix + localName),
      documentName,
      generated,
    );
  }

  #push(kind, role, token) {
    const observed = this.#stack.length + 1;
    if (observed > this.#maxNestingDepth)
      throw new ResourceLimitError(
        "The RDF text grammar nesting limit was exceeded",
        {
          resource: "maxTurtleNestingDepth",
          limit: this.#maxNestingDepth,
          observed,
        },
      );
    if (kind === REIFIED || kind === TRIPLE_TERM)
      this.#assertTripleDepth(token);
    const frame = new Frame(
      kind,
      role,
      this.#subject,
      this.#predicate,
      this.#object,
    );
    this.#stack.push(frame);
    this.#top = frame;
    return frame;
  }

  #pop() {
    const frame = this.#stack.pop();
    this.#top =
      this.#stack.length === 0 ? null : this.#stack[this.#stack.length - 1];
    this.#subject = frame.subject;
    this.#predicate = frame.predicate;
    this.#object = frame.object;
    return frame;
  }

  #emitTriple() {
    this.#emit(this.#subject, this.#predicate, this.#object);
  }

  #emit(subject, predicate, object, graph = this.#graph ?? this.#defaultGraph) {
    if (this.destroyed) return;
    const listeners = this.#listeners.get("data");
    if (listeners === undefined) return;
    const quad = this.#factory.quad(subject, predicate, object, graph);
    for (const listener of listeners) listener(quad);
    if (this.destroyed) throw stopCurrentToken;
  }

  #finish() {
    if (this.#ended) return;
    this.#ended = true;
    queueMicrotask(() => {
      if (!this.destroyed) this.#emitEvent("end");
    });
  }
}
