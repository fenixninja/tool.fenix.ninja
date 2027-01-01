import { coerceValue, type Fields, type FieldValue } from '@/lib/fields';
import { absoluteUrl, siteConfig } from '@/site.config';

export const ORGANIZATION_ID = absoluteUrl('/#organization');
export const WEBSITE_ID = absoluteUrl('/#website');

/** Canonical Organization node shared across structured data graphs. */
export function organizationSchema(): Record<string, unknown> {
  return {
    '@type': 'Organization',
    '@id': ORGANIZATION_ID,
    name: siteConfig.name,
    alternateName: [...siteConfig.alternateNames],
    url: absoluteUrl('/'),
    logo: {
      '@type': 'ImageObject',
      url: absoluteUrl('/icon-512.png'),
      width: 512,
      height: 512,
    },
    description:
      siteConfig.namesake && siteConfig.independenceNote
        ? `${siteConfig.description} ${siteConfig.independenceNote}`
        : siteConfig.description,
    ...(siteConfig.sameAs.length > 0 ? { sameAs: [...siteConfig.sameAs] } : {}),
  };
}

/** BreadcrumbList node (without `@context` when nested inside `@graph`, or standalone). */
export function breadcrumbSchema(
  items: readonly { name: string; path: string }[],
  standalone = false,
): Record<string, unknown> {
  return {
    ...(standalone ? { '@context': 'https://schema.org' } : {}),
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  };
}

/** Schema.org Action + EntryPoint + PropertyValueSpecification[] for a tool. */
export function toolActionSchema(options: {
  name: string;
  urlTemplate: string;
  httpMethod?: 'POST' | 'GET';
  fields: Fields;
  presetValues?: Readonly<Record<string, FieldValue>>;
}): Record<string, unknown> {
  const inputs = Object.entries(options.fields).map(([key, definition]) => {
    const override = options.presetValues?.[key];
    const defaultValue =
      override === undefined ? definition.default : coerceValue(definition, override);
    return {
      '@type': 'PropertyValueSpecification',
      valueName: key,
      name: definition.label,
      ...(definition.help ? { description: definition.help } : {}),
      defaultValue,
      ...(definition.kind === 'number'
        ? {
            ...(definition.min !== undefined ? { minValue: definition.min } : {}),
            ...(definition.max !== undefined ? { maxValue: definition.max } : {}),
            ...(definition.step !== undefined ? { stepValue: definition.step } : {}),
          }
        : {}),
      ...(definition.kind === 'text' && definition.maxLength !== undefined
        ? { valueMaxLength: definition.maxLength }
        : {}),
      ...(definition.kind === 'color' ? { valuePattern: '^#[0-9a-fA-F]{6}$' } : {}),
    };
  });

  return {
    '@type': 'Action',
    name: options.name,
    target: {
      '@type': 'EntryPoint',
      urlTemplate: options.urlTemplate,
      contentType: 'application/json',
      ...(options.httpMethod ? { httpMethod: options.httpMethod } : {}),
    },
    ...(inputs.length > 0 ? { input: inputs } : {}),
  };
}

/**
 * Emits a JSON-LD block. The data is built from the site's own metadata, never
 * from user input, and `<` is escaped so the JSON cannot close the script tag.
 */
export function JsonLd({ data }: { data: Record<string, unknown> | Record<string, unknown>[] }) {
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}
