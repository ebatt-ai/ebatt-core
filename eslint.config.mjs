import typescriptParser from "@typescript-eslint/parser";
import typescriptPlugin from "@typescript-eslint/eslint-plugin";
import reactHooksPlugin from "eslint-plugin-react-hooks";

export default [
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "build/**",
      "dist/**",
      ".open-next/**",
      // Generated build/test output. These are gitignored and hold no tracked
      // file. `.wrangler/**` is load-bearing: `eslint .` expands directories with
      // a default extension set that includes `.mjs` regardless of the `files`
      // patterns below, so without this entry a lint run following
      // `npm run preview:local` parses the generated Worker bundles under
      // `.wrangler/tmp/**` and exhausts heap (#870). Root-anchored on purpose —
      // do NOT rewrite as `**/coverage/**`, which would also match source
      // directories. Pinned by
      // src/__tests__/scripts/eslint-generated-output-ignores-guard.test.ts.
      ".wrangler/**",
      "coverage/**",
      "test-results/**",
      "playwright-report/**",
      "graphify-out/**",
      "e2e-results/**",
      "next-env.d.ts",
      "*.config.js",
      "*.config.ts",
      "*.config.mjs",
      "test-lead-api.js", // Legacy test file
    ],
  },
  {
    files: ["**/*.js", "**/*.jsx"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        console: "readonly",
        fetch: "readonly",
        process: "readonly",
        Buffer: "readonly",
      },
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
    },
    rules: {
      "no-unused-vars": "warn",
      "no-console": "off",
      "no-debugger": "error",
      "prefer-const": "warn",
    },
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser: typescriptParser,
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        console: "readonly",
        fetch: "readonly",
        process: "readonly",
        Buffer: "readonly",
      },
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
    },
    plugins: {
      "@typescript-eslint": typescriptPlugin,
      "react-hooks": reactHooksPlugin,
    },
    rules: {
      "react-hooks/rules-of-hooks": "warn",
      "react-hooks/exhaustive-deps": "warn",
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],
      "no-console": "off",
      "no-debugger": "error",
      "prefer-const": "warn",
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
];
