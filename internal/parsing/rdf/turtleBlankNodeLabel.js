// Turtle BLANK_NODE_LABEL character ranges adapted from N3.js 2.13.12.
// The MIT notice is retained in licenses/n3-2.13.12-LICENSE.
const pnBase =
  "A-Z_a-z\\u{C0}-\\u{D6}\\u{D8}-\\u{F6}\\u{F8}-\\u{2FF}\\u{370}-\\u{37D}\\u{37F}-\\u{1FFF}\\u{200C}-\\u{200D}\\u{2070}-\\u{218F}\\u{2C00}-\\u{2FEF}\\u{3001}-\\u{D7FF}\\u{F900}-\\u{FDCF}\\u{FDF0}-\\u{FFFD}\\u{10000}-\\u{EFFFF}";
const pnChars = `\\u{300}-\\u{36F}\\-0-9${pnBase}\\u{B7}\\u{203F}-\\u{2040}`;
export const turtleBlankNodeLabel = `[0-9${pnBase}](?:(?:\\.|[${pnChars}])*[${pnChars}])?`;
const completeLabel = new RegExp(`^${turtleBlankNodeLabel}(?![\\s\\S])`, "u");

export const isTurtleBlankNodeLabel = (label) =>
  typeof label === "string" && completeLabel.test(label);
