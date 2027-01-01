import type { Metadata } from 'next';
import { absoluteUrl, siteConfig } from '@/site.config';
import { AgentsConsole } from '@/site/AgentsConsole';
import {
  breadcrumbSchema,
  JsonLd,
  ORGANIZATION_ID,
  organizationSchema,
  WEBSITE_ID,
} from '@/site/JsonLd';
import { PageHeader } from '@/site/PageHeader';
import { toolCount } from '@/site/registry';
import { staticPageMetadata, staticPages } from '@/site/static-pages';
import { s } from '@/strings/site/agents';

export const metadata: Metadata = staticPageMetadata('agents');

export default function AgentsPage() {
  const url = absoluteUrl('/agents/');
  return (
    <div className="mx-auto max-w-[84rem] px-4 pt-8 sm:px-6">
      <PageHeader eyebrow={s.eyebrow} title={s.title}>
        {s.lead(toolCount())}
      </PageHeader>
      <AgentsConsole />
      <JsonLd
        data={[
          organizationSchema(),
          {
            '@context': 'https://schema.org',
            '@type': 'WebPage',
            '@id': `${url}#webpage`,
            url,
            name: staticPages.agents.title,
            description: staticPages.agents.description,
            isPartOf: { '@id': WEBSITE_ID },
            about: { '@id': ORGANIZATION_ID },
            inLanguage: siteConfig.locale,
          },
          breadcrumbSchema([{ name: staticPages.agents.name, path: '/agents/' }]),
        ]}
      />
    </div>
  );
}
