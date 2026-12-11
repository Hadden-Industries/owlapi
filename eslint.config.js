import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import compat from "eslint-plugin-compat";
import globals from "globals";

const shippedSourceFiles = [
  "index.js",
  "apibinding/**/*.js",
  "model/**/*.js",
  "io/**/*.js",
  "formats/**/*.js",
  "internal/**/*.js",
  "manchestersyntax/**/*.js",
  "modularity/locality/**/*.js",
  "profiles/**/*.js",
  "search/**/*.js",
  "util/index.js",
  "util/owlOntologyImportsClosureSetProvider.js",
  "util/owlOntologyMerger.js",
  "util/owlObjectDuplicator.js",
  "util/owlEntityRenamer.js",
  "util/owlEntityRemover.js",
  "util/simpleShortFormProvider.js",
  "util/annotationValueShortFormProvider.js",
];

const iteratorHelperCall =
  "CallExpression[callee.property.name=/^(drop|every|filter|find|flatMap|forEach|map|reduce|some|take|toArray)$/][callee.object.type='CallExpression']";
const iteratorHelperMessage =
  "This receiver is an iterator. Use standard iteration in the portable package.";

const qualityRules = {
  "no-var": "error",
  "prefer-const": "error",
  curly: ["error", "all"],
  "no-unused-vars": [
    "error",
    {
      vars: "all",
      args: "none",
      caughtErrors: "all",
      caughtErrorsIgnorePattern: "^_",
    },
  ],
  "no-console": ["warn", { allow: ["warn", "error"] }],
  semi: ["error", "always"],
  "no-undef": "error",
  "no-prototype-builtins": "error",
  "no-empty": ["error", { allowEmptyCatch: false }],
  "no-control-regex": "error",
  "no-redeclare": "error",
  eqeqeq: ["error", "always"],
  "no-bitwise": "error",
  "guard-for-in": "error",
  "no-caller": "error",
  "no-new": "error",
  "no-use-before-define": ["error", { functions: false }],
};

export default [
  {
    ignores: [
      "**/*.md",
      "coverage/**",
      ".release/**",
      "node_modules/**",
      "playwright-report/**",
      "test-results/**",
      "docs/conformance/generated/**",
      "docs/conformance/upstream/**",
      "docs/provenance/history-reconstruction/**",
      "util/owlapi-reference/fixtures/**",
      // Generated third-party source is checked by the provider build and
      // consumer contracts; repository style rules do not rewrite upstream.
      "internal/parsing/jsonld/provider/jsonld.js",
      ".github/actions/retain-artifact/dist/**",
      "API.md",
      "docs/compatibility/java-api-surface.md",
      "docs/Deep Review of Phase 19 and Phase 20 of the owlapi Implementation Plan \\[2026-08-24T1130\\].md",
      "docs/Deep Review of Phase 19 and Phase 20 of the owlapi Implementation Plan \\[2026-08-25T0020\\].md",
    ],
  },
  { ...js.configs.recommended, files: ["**/*.{js,mjs,cjs}"] },
  {
    files: ["**/*.{js,mjs}"],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      globals: {
        ...globals.node,
        ...globals.jest,
      },
    },
    rules: qualityRules,
  },
  {
    ...compat.configs["flat/recommended"],
    files: shippedSourceFiles,
    // The approved explicit Node transport boundary is not a browser entry.
    ignores: ["**/*.test.js", "**/*.test.mjs", "io/node/**"],
    settings: {
      ...compat.configs["flat/recommended"].settings,
      lintAllEsApis: true,
    },
    rules: {
      ...compat.configs["flat/recommended"].rules,
      "no-restricted-syntax": [
        "error",
        {
          selector:
            iteratorHelperCall +
            "[callee.object.callee.property.name=/^(entries|keys|values)$/]" +
            ":not([callee.object.callee.object.name='Object'])" +
            ":not([callee.object.callee.object.object.name=/^(globalThis|self|window)$/][callee.object.callee.object.property.name='Object'])",
          message: iteratorHelperMessage,
        },
        {
          selector:
            iteratorHelperCall +
            "[callee.object.callee.property.object.name='Symbol'][callee.object.callee.property.property.name='iterator']",
          message: iteratorHelperMessage,
        },
      ],
    },
  },
  prettier,
  {
    // Packed ordinals, bitsets and seeded integer hashes use 32-bit arithmetic.
    files: ["internal/collections/**/*.js"],
    rules: { "no-bitwise": "off" },
  },
  {
    // Import attributes bind producer-only JSON authorities; consumer syntax
    // retains its existing target.
    files: ["tooling/artifact-transport/*.mjs", "scripts/ci-qualification.mjs"],
    languageOptions: { ecmaVersion: 2025 },
  },
];
