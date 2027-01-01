import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { categories as defaultCategories, type Category } from '@/content/categories';
import { groupTools } from '@/content/category-groups';
import { allToolFields as defaultAllToolFields } from '@/generated/all-fields';
import { coerceValue, type Field, type Fields, type FieldValue } from '@/lib/fields';
import { toolId, toolPath, type ResolvedTool } from '@/lib/tool';
import {
  fieldsToJsonSchema as defaultFieldsToJsonSchema,
  type JsonSchemaProperty,
} from '@/lib/tool-schema';
import {
  callableChannelsOf as defaultCallableChannelsOf,
  isRemoteCallable as defaultIsRemoteCallable,
  shortTierOf as defaultShortTierOf,
  tierOf as defaultTierOf,
  type CallableChannel,
  type ExecutionTier,
  type ShortTier,
  type ToolTierRef,
} from '@/oaw/tiers';
import { siteConfig as defaultSiteConfig } from '@/site.config';
import { allTools as defaultAllTools, relatedTools as defaultRelatedTools } from '@/site/registry';
import { staticPages as defaultStaticPages, type StaticPage } from '@/site/static-pages';

export type OawArtifactResult = { written: number };

export type OawBuildContext = {
  rootDir?: string;
  outDir: string;
  siteConfig?: {
    name: string;
    teamName?: string;
    domainName?: string;
    url: string;
    description: string;
    tagline?: string;
    locale?: string;
  };
  absoluteUrl?: (routePath?: string) => string;
  categories?: readonly Category[];
  staticPages?: Readonly<Record<string, StaticPage>>;
  allTools?: readonly ResolvedTool[];
  allToolFields?: Readonly<Record<string, Fields>>;
  relatedTools?: (tool: ResolvedTool, limit?: number) => ResolvedTool[];
  presetsOf?: (id: string) => readonly ResolvedTool[];
  tierOf?: (tool: ToolTierRef) => ExecutionTier;
  shortTierOf?: (input: ExecutionTier | ToolTierRef) => ShortTier;
  callableChannelsOf?: (tool: ToolTierRef) => CallableChannel[];
  isRemoteCallable?: (tool: ToolTierRef) => boolean;
  fieldsToJsonSchema?: (
    fields: Fields,
    overrides?: Readonly<Record<string, FieldValue>> | null,
  ) => { properties: Record<string, JsonSchemaProperty>; required: string[] };
};

function yamlString(value: string): string {
  return JSON.stringify(value);
}

function resolveHelpers(ctx?: Partial<OawBuildContext>) {
  const siteConfig = ctx?.siteConfig ?? defaultSiteConfig;
  const absUrl =
    ctx?.absoluteUrl ??
    ((routePath = '/') => {
      const clean = routePath.startsWith('/') ? routePath : `/${routePath}`;
      return `${siteConfig.url.replace(/\/+$/, '')}${clean}`;
    });
  return {
    siteConfig,
    absoluteUrl: absUrl,
    categories: ctx?.categories ?? defaultCategories,
    staticPages: ctx?.staticPages ?? defaultStaticPages,
    allTools: ctx?.allTools ?? defaultAllTools,
    allToolFields: ctx?.allToolFields ?? defaultAllToolFields,
    relatedTools: ctx?.relatedTools ?? defaultRelatedTools,
    tierOf: ctx?.tierOf ?? defaultTierOf,
    shortTierOf: ctx?.shortTierOf ?? defaultShortTierOf,
    callableChannelsOf: ctx?.callableChannelsOf ?? defaultCallableChannelsOf,
    isRemoteCallable: ctx?.isRemoteCallable ?? defaultIsRemoteCallable,
    fieldsToJsonSchema: ctx?.fieldsToJsonSchema ?? defaultFieldsToJsonSchema,
  };
}

function formatFieldLine(
  key: string,
  definition: Field,
  schemaProp: JsonSchemaProperty,
  override?: FieldValue,
): string {
  const defaultValue =
    override === undefined ? definition.default : coerceValue(definition, override);
  const details: string[] = [
    `type: \`${schemaProp.type}\``,
    `default: \`${JSON.stringify(defaultValue)}\``,
  ];
  if (schemaProp.enum && schemaProp.enum.length > 0) {
    details.push(`enum: ${schemaProp.enum.map((v) => `\`${v}\``).join(', ')}`);
  }
  if (schemaProp.minimum !== undefined) details.push(`min: \`${schemaProp.minimum}\``);
  if (schemaProp.maximum !== undefined) details.push(`max: \`${schemaProp.maximum}\``);
  if (schemaProp['x-step'] !== undefined) details.push(`step: \`${schemaProp['x-step']}\``);
  if (schemaProp['x-unit']) details.push(`unit: \`${schemaProp['x-unit']}\``);
  if (schemaProp['x-when']) details.push('conditional (`when` predicate)');
  const help = definition.help ? ` — ${definition.help}` : '';
  return `- \`${key}\` (**${definition.label}**): ${details.join('; ')}${help}`;
}

function formatLimitsLines(tool: ResolvedTool): string[] {
  if (!tool.limits) return [];
  const items: string[] = [];
  if (tool.limits.maxInputBytes !== undefined) {
    items.push(`- Max file size: \`${tool.limits.maxInputBytes}\` bytes`);
  }
  if (tool.limits.maxTextBytes !== undefined) {
    items.push(`- Max text size: \`${tool.limits.maxTextBytes}\` bytes`);
  }
  if (tool.limits.maxFiles !== undefined) {
    items.push(`- Max files: \`${tool.limits.maxFiles}\``);
  }
  if (tool.limits.maxTotalBytes !== undefined) {
    items.push(`- Max combined size: \`${tool.limits.maxTotalBytes}\` bytes`);
  }
  if (tool.limits.warnBytes !== undefined) {
    items.push(`- Large file warning threshold: \`${tool.limits.warnBytes}\` bytes`);
  }
  return items;
}

export function renderToolMarkdown(tool: ResolvedTool, ctx?: Partial<OawBuildContext>): string {
  const h = resolveHelpers(ctx);
  const id = toolId(tool);
  const pageUrl = h.absoluteUrl(toolPath(tool));
  const schemaUrl = h.absoluteUrl(`/schemas/tools/${id}.json`);
  const tier = h.tierOf(tool);
  const shortTier = h.shortTierOf(tier);
  const channels = h.callableChannelsOf(tool);
  const remote = h.isRemoteCallable(tool);
  const fields = h.allToolFields[tool.host] ?? {};
  const { properties } = h.fieldsToJsonSchema(fields, tool.preset?.values);
  const related = h.relatedTools(tool);
  const category = h.categories.find((c) => c.id === tool.category);

  const lines: string[] = [
    '---',
    `title: ${yamlString(tool.title)}`,
    `url: ${yamlString(pageUrl)}`,
    `canonical: ${yamlString(pageUrl)}`,
    `category: ${yamlString(tool.category)}`,
    `toolId: ${yamlString(id)}`,
    `hostId: ${yamlString(tool.host)}`,
    `presetOf: ${tool.preset ? yamlString(tool.host) : 'null'}`,
    `executionTier: ${yamlString(tier)}`,
    `callableVia: [${channels.map((c) => yamlString(c)).join(', ')}]`,
    `schemaUrl: ${yamlString(schemaUrl)}`,
    'uploads: false',
    '---',
    '',
    `# ${tool.title}`,
    '',
    `> ${tool.description}`,
    '',
    tool.intro,
    '',
    '## Execution & Machine Interface',
    '',
    `- **Category:** [${category?.name ?? tool.category}](${h.absoluteUrl(`/${tool.category}/`)})`,
    `- **Execution tier:** \`${tier}\` (Tier ${shortTier})`,
    `- **Callable via:** ${channels.map((c) => `\`${c}\``).join(', ')}`,
    `- **JSON Schema:** [${schemaUrl}](${schemaUrl})`,
    `- **Browser execution:** 100% local in-tab, zero uploads`,
    ...(remote
      ? [
          `- **Remote REST endpoint:** \`POST ${h.absoluteUrl(`/api/tools/${id}`)}\` (stateless, non-retaining)`,
          `- **MCP category endpoint:** \`${h.absoluteUrl(`/mcp/${tool.category}`)}\``,
        ]
      : [
          `- **Remote execution:** Not supported remotely (browser-only / requires browser engine; invoke via WebMCP \`navigator.modelContext\`)`,
        ]),
  ];

  if (tool.preset) {
    lines.push(`- **Preset of:** [${tool.host}](${h.absoluteUrl(`/${tool.host}/`)})`);
    const presetEntries = Object.entries(tool.preset.values);
    if (presetEntries.length > 0) {
      lines.push(
        `- **Preset defaults:** ${presetEntries.map(([k, v]) => `\`${k}=${JSON.stringify(v)}\``).join(', ')}`,
      );
    }
  }

  if (tool.accepts || tool.produces || tool.limits) {
    lines.push('', '## Inputs, Outputs & Limits', '');
    if (tool.accepts) {
      lines.push(`- **Action:** ${tool.accepts.action} (intent: \`${tool.accepts.intent}\`)`);
      if (tool.accepts.kinds.length > 0) {
        lines.push(
          `- **Accepted file kinds:** ${tool.accepts.kinds.map((k) => `\`${k}\``).join(', ')}`,
        );
      }
      if (tool.accepts.text && tool.accepts.text.length > 0) {
        lines.push(
          `- **Recognised text signals:** ${tool.accepts.text.map((t) => `\`${t}\``).join(', ')}`,
        );
      }
      if (tool.accepts.minFiles !== undefined) {
        lines.push(`- **Minimum files:** \`${tool.accepts.minFiles}\``);
      }
      if (tool.accepts.maxFiles !== undefined) {
        lines.push(`- **Maximum files:** \`${tool.accepts.maxFiles}\``);
      }
    }
    if (tool.produces) {
      lines.push(
        `- **Produced file kinds:** ${tool.produces.kinds.map((k) => `\`${k}\``).join(', ')}`,
      );
    }
    lines.push(...formatLimitsLines(tool));
  }

  if (tool.howItWorks.length > 0) {
    lines.push('', '## How It Works', '');
    tool.howItWorks.forEach((step, index) => {
      lines.push(`${index + 1}. ${step}`);
    });
  }

  const fieldEntries = Object.entries(fields);
  lines.push('', '## Options Schema', '');
  if (fieldEntries.length === 0) {
    lines.push('This tool has no configurable options.');
  } else {
    for (const [key, definition] of fieldEntries) {
      const schemaProp = properties[key];
      if (schemaProp) {
        lines.push(formatFieldLine(key, definition, schemaProp, tool.preset?.values[key]));
      }
    }
  }

  if (tool.faq.length > 0) {
    lines.push('', '## Frequently Asked Questions', '');
    for (const item of tool.faq) {
      lines.push(`### ${item.q}`, '', item.a, '');
    }
  }

  if (related.length > 0) {
    lines.push('## Related Tools', '');
    for (const other of related) {
      lines.push(`- [${other.title}](${h.absoluteUrl(toolPath(other))}): ${other.description}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

export function renderCategoryMarkdown(
  category: Category,
  tools: readonly ResolvedTool[],
  ctx?: Partial<OawBuildContext>,
): string {
  const h = resolveHelpers(ctx);
  const url = h.absoluteUrl(`/${category.id}/`);
  const primary = tools.filter((t) => !t.preset);
  const presets = tools.filter((t) => t.preset !== undefined);
  const groups = groupTools(category.id, primary);

  const lines: string[] = [
    '---',
    `title: ${yamlString(category.name)}`,
    `url: ${yamlString(url)}`,
    `canonical: ${yamlString(url)}`,
    `category: ${yamlString(category.id)}`,
    `toolCount: ${tools.length}`,
    `primaryToolCount: ${primary.length}`,
    `shortcutCount: ${presets.length}`,
    'uploads: false',
    '---',
    '',
    `# ${category.name}`,
    '',
    `> ${category.description}`,
    '',
    `- **Total routes:** ${tools.length} (${primary.length} primary tools, ${presets.length} shortcuts)`,
    `- **MCP category endpoint:** \`${h.absoluteUrl(`/mcp/${category.id}`)}\``,
    '',
  ];

  for (const group of groups) {
    lines.push(`## ${group.label}`, '');
    for (const tool of group.tools) {
      const tier = h.shortTierOf(h.tierOf(tool));
      lines.push(
        `- [${tool.title}](${h.absoluteUrl(toolPath(tool))}) (Tier ${tier}): ${tool.description}`,
      );
    }
    lines.push('');
  }

  if (presets.length > 0) {
    lines.push('## Quick Shortcuts', '');
    for (const preset of presets) {
      const tier = h.shortTierOf(h.tierOf(preset));
      lines.push(
        `- [${preset.title}](${h.absoluteUrl(toolPath(preset))}) (preset of \`${preset.host}\`, Tier ${tier}): ${preset.description}`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function renderHomeMarkdown(ctx?: Partial<OawBuildContext>): string {
  const h = resolveHelpers(ctx);
  const url = h.absoluteUrl('/');
  const total = h.allTools.length;
  const shortcuts = h.allTools.filter((t) => t.preset !== undefined).length;
  const primary = total - shortcuts;
  const remoteCount = h.allTools.filter((t) => h.isRemoteCallable(t)).length;

  const lines: string[] = [
    '---',
    `title: ${yamlString(h.siteConfig.name)}`,
    `url: ${yamlString(url)}`,
    `canonical: ${yamlString(url)}`,
    `toolCount: ${total}`,
    `categoryCount: ${h.categories.length}`,
    'uploads: false',
    '---',
    '',
    `# ${h.siteConfig.name}`,
    '',
    `> ${h.siteConfig.description}`,
    '',
    `- **Tools:** ${total} total (${primary} primary tools, ${shortcuts} shortcuts) across ${h.categories.length} categories`,
    `- **Browser execution:** 100% local in-tab (WebMCP \`navigator.modelContext\`), zero uploads, free`,
    `- **Remote agent API:** ${remoteCount} remote-callable Tier A and supported Tier B routes via MCP, A2A and REST`,
    '',
    '## Discovery & API Endpoints',
    '',
    `- [llms.txt](${h.absoluteUrl('/llms.txt')})`,
    `- [llms-full.txt](${h.absoluteUrl('/llms-full.txt')})`,
    `- [tools.json](${h.absoluteUrl('/tools.json')})`,
    `- [openapi.json](${h.absoluteUrl('/openapi.json')})`,
    `- [A2A Agent Card](${h.absoluteUrl('/.well-known/agent.json')})`,
    `- [MCP Manifest](${h.absoluteUrl('/.well-known/mcp.json')})`,
    `- [WWAW Agent Manifest](${h.absoluteUrl('/agent-manifest.json')})`,
    `- [All Tools Directory](${h.absoluteUrl('/tools/')})`,
    '',
    '## Categories',
    '',
  ];

  for (const category of h.categories) {
    const catTools = h.allTools.filter((t) => t.category === category.id);
    lines.push(
      `- [${category.name}](${h.absoluteUrl(`/${category.id}/`)}) (${catTools.length} tools): ${category.description}`,
    );
  }

  lines.push('');
  return lines.join('\n');
}

export function renderAllToolsMarkdown(ctx?: Partial<OawBuildContext>): string {
  const h = resolveHelpers(ctx);
  const url = h.absoluteUrl('/tools/');

  const lines: string[] = [
    '---',
    'title: "All Tools"',
    `url: ${yamlString(url)}`,
    `canonical: ${yamlString(url)}`,
    `toolCount: ${h.allTools.length}`,
    'uploads: false',
    '---',
    '',
    `# All Tools on ${h.siteConfig.name}`,
    '',
    `> Complete directory of ${h.allTools.length} tools across ${h.categories.length} categories.`,
    '',
  ];

  for (const category of h.categories) {
    const catTools = h.allTools.filter((t) => t.category === category.id);
    lines.push(`## ${category.name}`, '', category.description, '');
    for (const tool of catTools) {
      const id = toolId(tool);
      const tier = h.shortTierOf(h.tierOf(tool));
      lines.push(
        `- [${tool.title}](${h.absoluteUrl(toolPath(tool))}) (\`${id}\`, Tier ${tier}): ${tool.description}`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function renderStaticPageMarkdown(page: StaticPage, ctx?: Partial<OawBuildContext>): string {
  const h = resolveHelpers(ctx);
  const url = h.absoluteUrl(page.path);

  const lines: string[] = [
    '---',
    `title: ${yamlString(page.title)}`,
    `url: ${yamlString(url)}`,
    `canonical: ${yamlString(url)}`,
    ...(page.noindex ? ['noindex: true'] : []),
    'uploads: false',
    '---',
    '',
    `# ${page.title}`,
    '',
    `> ${page.description}`,
    '',
    `- **Canonical HTML page:** [${url}](${url})`,
    `- **Home:** [${h.absoluteUrl('/')}](${h.absoluteUrl('/')})`,
    `- **All tools:** [${h.absoluteUrl('/tools/')}](${h.absoluteUrl('/tools/')})`,
    '',
  ];

  return lines.join('\n');
}

function writeMarkdownFile(filePath: string, content: string): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

export async function generateMarkdownArtifacts(
  ctx?: Partial<OawBuildContext>,
): Promise<OawArtifactResult> {
  const outDir = ctx?.outDir ?? path.resolve(process.cwd(), 'out');
  const mdRoot = path.join(outDir, '_md');
  const h = resolveHelpers(ctx);
  let written = 0;

  writeMarkdownFile(path.join(mdRoot, 'index.md'), renderHomeMarkdown(ctx));
  written += 1;

  writeMarkdownFile(path.join(mdRoot, 'tools', 'index.md'), renderAllToolsMarkdown(ctx));
  written += 1;

  const toolsByCategory = new Map<string, ResolvedTool[]>();
  for (const category of h.categories) toolsByCategory.set(category.id, []);
  for (const tool of h.allTools) toolsByCategory.get(tool.category)?.push(tool);

  for (const category of h.categories) {
    const catTools = toolsByCategory.get(category.id) ?? [];
    writeMarkdownFile(
      path.join(mdRoot, category.id, 'index.md'),
      renderCategoryMarkdown(category, catTools, ctx),
    );
    written += 1;
  }

  for (const tool of h.allTools) {
    writeMarkdownFile(
      path.join(mdRoot, tool.category, tool.slug, 'index.md'),
      renderToolMarkdown(tool, ctx),
    );
    written += 1;
  }

  for (const [id, page] of Object.entries(h.staticPages)) {
    const slugDir = page.path.replace(/^\/|\/$/g, '') || id;
    writeMarkdownFile(path.join(mdRoot, slugDir, 'index.md'), renderStaticPageMarkdown(page, ctx));
    written += 1;
  }

  return { written };
}
