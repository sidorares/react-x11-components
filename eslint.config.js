// eslint has only the JavaScript in this repo left to work with — this file,
// and anything else that stays `.js`/`.mjs`. The TypeScript is out of its
// reach: typescript-eslint's parser needs the classic `typescript` JS API,
// and TypeScript 7 (the native compiler this repo builds with) does not ship
// one. See AGENTS.md, "Linting", for when that changes.
//
// `tsc` carries the load in the meantime. `strict` plus `noUnusedLocals` in
// tsconfig.json is exactly what the `no-unused-vars` rule below was doing,
// and eslint-plugin-react is gone with the last `.jsx` file — the two rules
// it contributed only ever existed to stop `no-unused-vars` flagging an
// `import React` that the classic JSX transform needed.
import js from '@eslint/js';
import globals from 'globals';

export default [
  // Build output. Never linted, never formatted, never committed.
  //
  // `.claude/` holds agent worktrees — whole checkouts of this repo, build
  // output and all. Git ignores them locally, CI never sees them, and eslint
  // walking them buries a real failure under hundreds of lines from minified
  // vendor bundles. The ignores below are relative to this config, so they
  // never match the copies nested under a worktree; only this entry does.
  //
  // The docs site is its own project with its own dependencies, its own
  // module system (Docusaurus config is CommonJS) and JSX in `src/pages/` —
  // none of which this flat config describes. It is not published, and
  // `npm run docs:build` is what actually checks it.
  {
    ignores: [
      '.claude/**',
      'dist/**',
      'packages/*/dist/**',
      'website/node_modules/**',
      'website/build/**',
      'website/.docusaurus/**',
      'website/docs/reference/**',
      'website/docusaurus.config.js',
      'website/sidebars.js',
      'website/src/**',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.node,
    },
    rules: {
      'no-unused-vars': ['error', { args: 'none' }],
    },
  },
];
