import { parse } from "bcp-47";

// RFC 5646 section 2.2.9 defines well-formedness by the grammar. Keep the
// original tag kind so each syntax can admit its own productions.
export const languageTagKind = (tag) => parse(tag, { normalize: false })?.type;
