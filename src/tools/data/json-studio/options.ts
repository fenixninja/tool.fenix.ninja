import { field, type Fields, type FieldValues } from '@/lib/fields';
import { code } from '@/lib/strings';
import { s } from './strings';

export const fields = {
  tab: field.segmented(
    s.workspaceTab,
    {
      format: s.tabFormat,
      tree: s.tabTree,
      query: s.tabQuery,
      diff: s.tabDiff,
      convert: s.tabConvert,
    },
    'format',
  ),
  indent: field.segmented(
    s.indent,
    { '2': s.twoSpaces, '4': s.fourSpaces, tab: s.tabIndent, min: s.minify },
    '2',
  ),
  sortKeys: field.toggle(s.sortKeys, false),
  target: field.segmented(
    s.convertTo,
    { yaml: 'YAML', csv: 'CSV', ts: s.targetTypeScript, sql: 'SQL' },
    'yaml',
  ),
  sqlDialect: field.select(
    s.sqlDialect,
    {
      postgres: s.dialectPostgres,
      mysql: s.dialectMysql,
      sqlite: s.dialectSqlite,
      sqlserver: s.dialectSqlServer,
    },
    'postgres',
  ),
  sqlTable: field.text(s.sqlTable, code`records`, { placeholder: code`records` }),
  tsRootName: field.text(s.tsRootName, code`Root`, { placeholder: code`Root` }),
} satisfies Fields;

export type Options = FieldValues<typeof fields>;
