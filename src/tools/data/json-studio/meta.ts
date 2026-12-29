import { defineTool } from '@/lib/tool';

export default defineTool({
  slug: 'json-studio',
  category: 'data',
  title: 'JSON Studio',
  description:
    'Format, validate, inspect, query with JSONPath, compare diffs, and convert JSON to YAML, CSV, TypeScript, or SQL locally in your browser.',
  intro:
    'Work with JSON in one multi-tab workbench instead of bouncing between separate utilities. Validate syntax with exact line and column diagnostics, format or minify while preserving large numbers verbatim, explore nested structures in a collapsible tree with instant JSONPath copy, and query documents in a background worker.\n\nSwitch tabs to compare two JSON payloads structurally or line by line, or convert arrays and objects into YAML, CSV, TypeScript interfaces, or SQL CREATE TABLE and INSERT statements. Everything runs on your device with zero uploads.',
  keywords: [
    'json workbench',
    'json ide',
    'json viewer',
    'json tree explorer',
    'jsonpath query',
    'json diff',
    'json to yaml',
    'json to csv',
    'json to typescript',
    'json to sql',
    'json formatter',
    'json validator',
  ],
  related: [
    'code/json-formatter',
    'data/json-validator',
    'data/jsonpath-tester',
    'data/json-diff',
    'data/yaml-json-converter',
    'data/json-to-csv',
    'code/json-to-typescript',
    'data/json-to-sql',
  ],
  flags: { needsWorker: true },
  howItWorks: [
    'Parsing uses a strict RFC 8259 scanner for exact line and column error locations alongside a lossless tree that preserves long integers, decimal precision, and unusual keys like __proto__.',
    'The interactive tree builds nodes lazily and formats each location as a copyable RFC 9535 JSONPath so you can pinpoint values inside deeply nested payloads.',
    'JSONPath queries and structural comparisons run inside a dedicated Web Worker with script evaluation disabled and a ten-second timeout so large files never freeze the tab.',
    'Conversions reuse shared CSV and SQL emitters and lazy-loaded YAML and diff libraries that are only fetched when you switch to those tabs.',
  ],
  faq: [
    {
      q: 'Does JSON Studio upload my JSON files or API payloads?',
      a: 'No. Formatting, tree exploration, JSONPath queries, diffs, and conversions all run inside your browser tab on your device, and nothing is sent to a server.',
    },
    {
      q: 'Are large numbers and duplicate keys handled safely?',
      a: 'Yes. Numbers keep their exact source digits so 20-digit identifiers or trailing decimals like 1.10 are not rounded, and duplicate keys or unsafe integers are flagged with warnings.',
    },
    {
      q: 'Why are filter expressions like [?(@.price < 10)] blocked in JSONPath?',
      a: 'Filter scripts execute arbitrary JavaScript expressions. For safety, script evaluation is always turned off; you can still use wildcards, slices, unions, recursive descent (..), and parent/key selectors.',
    },
    {
      q: 'Which export formats are supported?',
      a: 'You can save or copy formatted or minified JSON, JSONPath query results, YAML documents, RFC 4180 CSV with formula protection, TypeScript interfaces or type aliases, and PostgreSQL, MySQL, SQLite, or SQL Server SQL scripts.',
    },
  ],
  accepts: {
    kinds: ['application/json', 'application/json5'],
    maxFiles: 1,
    action: 'Inspect & format',
    intent: 'edit',
    relevance: 68,
    text: ['json'],
  },
  produces: {
    kinds: ['application/json', 'application/yaml', 'text/csv', 'application/typescript'],
  },
  limits: {
    maxInputBytes: 20 * 1024 * 1024,
    maxTextBytes: 5 * 1024 * 1024,
  },
});
