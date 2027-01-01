import { categories } from '@/content/categories';
import { allToolFields } from '@/generated/all-fields';
import { coerceValue, type Field, type Fields, type FieldValue } from '@/lib/fields';
import { toolId, toolPath, type ResolvedTool } from '@/lib/tool';
import { callableChannelsOf, shortTierOf, tierOf } from '@/oaw/tiers';
import { absoluteUrl, siteConfig } from '@/site.config';
import { allTools, toolCount, toolsInCategory } from '@/site/registry';
import { s } from '@/strings/site/pages';

export const dynamic = 'force-static';

function formatFieldSummary(
  fields: Fields,
  overrides?: Readonly<Record<string, FieldValue>>,
): string {
  const entries = Object.entries(fields);
  if (entries.length === 0) return s.llmsFullNoOptions;
  return entries
    .map(([key, def]: [string, Field]) => {
      const override = overrides?.[key];
      const defVal = override === undefined ? def.default : coerceValue(def, override);
      const parts = [def.kind, JSON.stringify(defVal)];
      if (def.kind === 'select') {
        parts.push(`[${def.options.map((o) => o.value).join('|')}]`);
      } else if (def.kind === 'number') {
        if (def.min !== undefined || def.max !== undefined) {
          parts.push(`[${def.min ?? ''}..${def.max ?? ''}]`);
        }
        if (def.unit) parts.push(def.unit);
      }
      if (def.when) parts.push('conditional');
      return `${key} (${parts.join(', ')})`;
    })
    .join('; ');
}

function formatLimits(tool: ResolvedTool): string | null {
  if (!tool.limits) return null;
  const parts: string[] = [];
  if (tool.limits.maxInputBytes !== undefined) {
    parts.push(`maxInputBytes=${tool.limits.maxInputBytes}`);
  }
  if (tool.limits.maxTextBytes !== undefined) {
    parts.push(`maxTextBytes=${tool.limits.maxTextBytes}`);
  }
  if (tool.limits.maxFiles !== undefined) {
    parts.push(`maxFiles=${tool.limits.maxFiles}`);
  }
  if (tool.limits.maxTotalBytes !== undefined) {
    parts.push(`maxTotalBytes=${tool.limits.maxTotalBytes}`);
  }
  if (tool.limits.warnBytes !== undefined) {
    parts.push(`warnBytes=${tool.limits.warnBytes}`);
  }
  return parts.length > 0 ? parts.join(', ') : null;
}

function formatAccepts(tool: ResolvedTool): string | null {
  const accepts = tool.accepts;
  if (!accepts) return null;
  const parts: string[] = [];
  if (accepts.kinds.length > 0) parts.push(accepts.kinds.join(', '));
  if (accepts.text?.length) parts.push(`text=[${accepts.text.join(', ')}]`);
  parts.push(`intent=${accepts.intent}`);
  parts.push(`action=${JSON.stringify(accepts.action)}`);
  if (accepts.minFiles !== undefined) parts.push(`minFiles=${accepts.minFiles}`);
  if (accepts.maxFiles !== undefined) parts.push(`maxFiles=${accepts.maxFiles}`);
  return parts.join('; ');
}

/**
 * Full plain-text reference of all tools grouped by category (/llms-full.txt).
 */
export function GET() {
  const total = toolCount();
  const shortcuts = allTools.filter((tool) => tool.preset !== undefined).length;
  const primary = total - shortcuts;

  const lines: string[] = [
    s.llmsFullTitle(siteConfig.name),
    '',
    s.llmsFullSummary(
      siteConfig.name,
      absoluteUrl('/'),
      total,
      primary,
      shortcuts,
      categories.length,
    ),
    '',
  ];

  for (const category of categories) {
    const tools = toolsInCategory(category.id);
    lines.push(s.llmsFullCategoryHeading(category.name, category.id, tools.length));
    lines.push('');
    lines.push(category.description);
    lines.push('');

    for (const tool of tools) {
      const id = toolId(tool);
      const tier = tierOf(tool);
      const shortTier = shortTierOf(tier);
      const channels = callableChannelsOf(tool);
      const fields = allToolFields[tool.host] ?? {};
      const accepts = formatAccepts(tool);
      const limits = formatLimits(tool);

      lines.push(`### ${tool.title} (\`${id}\`)`);
      lines.push('');
      lines.push(tool.description);
      lines.push('');
      lines.push(`- ${s.llmsFullUrlLabel}: ${absoluteUrl(toolPath(tool))}`);
      lines.push(`- ${s.llmsFullTierLabel}: ${tier} (${shortTier})`);
      lines.push(`- ${s.llmsFullChannelsLabel}: ${channels.join(', ')}`);
      lines.push(`- ${s.llmsFullSchemaLabel}: ${absoluteUrl(`/schemas/tools/${id}.json`)}`);
      if (tool.preset) {
        lines.push(`- ${s.llmsFullPresetOfLabel}: ${tool.host}`);
      }
      if (accepts) {
        lines.push(`- ${s.llmsFullAcceptsLabel}: ${accepts}`);
      }
      if (tool.produces) {
        lines.push(`- ${s.llmsFullProducesLabel}: ${tool.produces.kinds.join(', ')}`);
      }
      if (limits) {
        lines.push(`- ${s.llmsFullLimitsLabel}: ${limits}`);
      }
      lines.push(`- ${s.llmsFullFieldsLabel}: ${formatFieldSummary(fields, tool.preset?.values)}`);
      if (tool.howItWorks.length > 0) {
        lines.push(`- ${s.llmsFullHowItWorksLabel}:`);
        tool.howItWorks.forEach((step, index) => {
          lines.push(`  ${index + 1}. ${step}`);
        });
      }
      lines.push('');
    }
  }

  return new Response(lines.join('\n'), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
