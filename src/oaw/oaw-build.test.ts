import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GET as getLlmsFullTxt } from '@/app/llms-full.txt/route';
import { GET as getLlmsTxt } from '@/app/llms.txt/route';
import { CATEGORY_IDS } from '@/content/categories';
import { toolId } from '@/lib/tool';
import { isRemoteCallable, tierOf } from '@/oaw/tiers';
import { absoluteUrl, siteConfig } from '@/site.config';
import { JsonLd } from '@/site/JsonLd';
import { ToolPage } from '@/site/ToolPage';
import { allTools, getToolById } from '@/site/registry';
import { staticPages } from '@/site/static-pages';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

let tmpDir = '';

function collectRefs(node: unknown, refs: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const item of node) collectRefs(item, refs);
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === '$ref' && typeof value === 'string') refs.push(value);
      else collectRefs(value, refs);
    }
  }
  return refs;
}

function parseFrontmatter(markdown: string): { frontmatter: string; body: string } {
  expect(markdown.startsWith('---\n')).toBe(true);
  const end = markdown.indexOf('\n---\n', 4);
  expect(end).toBeGreaterThan(4);
  return {
    frontmatter: markdown.slice(4, end),
    body: markdown.slice(end + 5),
  };
}

function findJsonLdProps(node: ReactNode): Record<string, unknown> | null {
  if (!isValidElement(node)) {
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = findJsonLdProps(child);
        if (found) return found;
      }
    }
    return null;
  }
  const el = node as ReactElement<{ data?: Record<string, unknown>; children?: ReactNode }>;
  if (el.type === JsonLd && el.props.data) return el.props.data;
  return findJsonLdProps(el.props.children);
}

beforeAll(() => {
  tmpDir = mkdtempSync(path.join(os.tmpdir(), 'oaw-build-test-'));
  execFileSync(
    'node',
    [path.join(ROOT, 'scripts', 'generate-oaw.mjs'), '--dir', tmpDir, '--quiet'],
    {
      cwd: ROOT,
      stdio: 'pipe',
    },
  );
}, 30_000);

afterAll(() => {
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
});

describe('OAW build-time static artifacts', () => {
  it('writes all 852 per-tool JSON Schema Draft 2020-12 files', () => {
    expect(allTools).toHaveLength(852);
    for (const tool of allTools) {
      const id = toolId(tool);
      const file = path.join(tmpDir, 'schemas', 'tools', tool.category, `${tool.slug}.json`);
      expect(existsSync(file), id).toBe(true);
    }

    const decoder = JSON.parse(
      readFileSync(path.join(tmpDir, 'schemas', 'tools', 'code', 'base64-decoder.json'), 'utf8'),
    ) as {
      $schema: string;
      $id: string;
      'x-execution-tier': string;
      properties: { options?: { properties?: { mode?: { default?: string } } } };
    };
    expect(decoder.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(decoder.$id).toBe(absoluteUrl('/schemas/tools/code/base64-decoder.json'));
    expect(decoder['x-execution-tier']).toBe('isomorphic');
    expect(decoder.properties.options?.properties?.mode?.default).toBe('decode');
  });

  it('generates a valid OpenAPI 3.1.0 document with zero broken $refs', () => {
    const doc = JSON.parse(readFileSync(path.join(tmpDir, 'openapi.json'), 'utf8')) as {
      openapi: string;
      info: { title: string };
      servers: Array<{ url: string }>;
      paths: Record<string, unknown>;
      components: { schemas: Record<string, unknown> };
    };

    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toContain(siteConfig.name);
    expect(doc.servers).toEqual([{ url: siteConfig.url }]);

    expect(doc.paths['/mcp']).toBeDefined();
    expect(doc.paths['/mcp/{category}']).toBeDefined();
    expect(doc.paths['/a2a']).toBeDefined();
    expect(doc.paths['/tools.json']).toBeDefined();
    expect(doc.paths['/oauth/token']).toBeDefined();

    for (const tool of allTools) {
      const route = `/api/tools/${tool.category}/${tool.slug}`;
      if (isRemoteCallable(tool)) {
        expect(doc.paths[route], route).toBeDefined();
      } else {
        expect(doc.paths[route], route).toBeUndefined();
      }
    }
    expect(doc.paths['/api/tools/image/image-resizer']).toBeUndefined();
    expect(doc.paths['/api/tools/pdf/protect-pdf']).toBeUndefined();

    const refs = collectRefs(doc);
    expect(refs.length).toBeGreaterThan(400);
    for (const ref of refs) {
      expect(ref.startsWith('#/components/schemas/'), ref).toBe(true);
      const schemaName = ref.slice('#/components/schemas/'.length);
      expect(doc.components.schemas[schemaName], ref).toBeDefined();
    }
  });

  it('writes _md/index.md, 12 category indexes, 852 tool mirrors, and static page mirrors with frontmatter', () => {
    const homeMd = readFileSync(path.join(tmpDir, '_md', 'index.md'), 'utf8');
    const homeParsed = parseFrontmatter(homeMd);
    expect(homeParsed.frontmatter).toContain(`title: ${JSON.stringify(siteConfig.name)}`);
    expect(homeParsed.frontmatter).toContain('uploads: false');
    expect(homeParsed.body).toContain(siteConfig.name);

    const toolsMd = readFileSync(path.join(tmpDir, '_md', 'tools', 'index.md'), 'utf8');
    expect(parseFrontmatter(toolsMd).body).toContain(siteConfig.name);

    for (const categoryId of CATEGORY_IDS) {
      const catFile = path.join(tmpDir, '_md', categoryId, 'index.md');
      expect(existsSync(catFile), catFile).toBe(true);
      const { frontmatter } = parseFrontmatter(readFileSync(catFile, 'utf8'));
      expect(frontmatter).toContain(`category: ${JSON.stringify(categoryId)}`);
    }

    for (const tool of allTools) {
      const id = toolId(tool);
      const mdFile = path.join(tmpDir, '_md', tool.category, tool.slug, 'index.md');
      expect(existsSync(mdFile), id).toBe(true);
      const { frontmatter } = parseFrontmatter(readFileSync(mdFile, 'utf8'));
      expect(frontmatter, id).toContain(`toolId: ${JSON.stringify(id)}`);
      expect(frontmatter, id).toContain(`executionTier: ${JSON.stringify(tierOf(tool))}`);
      expect(frontmatter, id).toContain('uploads: false');
    }

    for (const [id, page] of Object.entries(staticPages)) {
      const slugDir = page.path.replace(/^\/|\/$/g, '') || id;
      const staticFile = path.join(tmpDir, '_md', slugDir, 'index.md');
      expect(existsSync(staticFile), staticFile).toBe(true);
      parseFrontmatter(readFileSync(staticFile, 'utf8'));
    }
  });

  it('writes valid .well-known/*, agent-manifest.json, and router network manifests with resolved siteConfig.name', () => {
    const agentCard = JSON.parse(
      readFileSync(path.join(tmpDir, '.well-known', 'agent.json'), 'utf8'),
    ) as {
      name: string;
      url: string;
      documentationUrl: string;
      authentication: { schemes: string[] };
      skills: Array<{ id: string }>;
    };
    expect(agentCard.name).toBe(siteConfig.name);
    expect(agentCard.url).toBe(absoluteUrl('/a2a'));
    expect(agentCard.documentationUrl).toBe(absoluteUrl('/llms.txt'));
    expect(agentCard.authentication.schemes).toEqual(['rfc9421', 'oauth2-dpop', 'x402']);
    expect(agentCard.skills.map((s) => s.id)).toEqual([...CATEGORY_IDS]);

    const mcpManifest = JSON.parse(
      readFileSync(path.join(tmpDir, '.well-known', 'mcp.json'), 'utf8'),
    ) as {
      protocolVersion: string;
      name: string;
      transport: { type: string; url: string };
      segmentedEndpoints: Record<string, string>;
      browserRuntime: { webmcp: boolean; tiers: string[] };
      remoteTiers: string[];
    };
    expect(mcpManifest.protocolVersion).toBe('2025-03-26');
    expect(mcpManifest.name).toBe(siteConfig.name);
    expect(mcpManifest.transport).toEqual({
      type: 'streamable-http',
      url: absoluteUrl('/mcp'),
    });
    expect(Object.keys(mcpManifest.segmentedEndpoints)).toEqual([...CATEGORY_IDS]);
    expect(mcpManifest.browserRuntime).toEqual({ webmcp: true, tiers: ['A', 'B', 'C'] });
    expect(mcpManifest.remoteTiers).toEqual(['A', 'B']);

    const agentManifest = JSON.parse(
      readFileSync(path.join(tmpDir, 'agent-manifest.json'), 'utf8'),
    ) as {
      spec_version: string;
      origin: string;
      name: string;
      runtime_mode: string;
      networks: { toolbox_router: { hocon: string } };
    };
    expect(agentManifest.spec_version).toBe('wwaw-mvp-0.1');
    expect(agentManifest.origin).toBe(siteConfig.url);
    expect(agentManifest.name).toBe(siteConfig.name);
    expect(agentManifest.runtime_mode).toBe('hybrid-browser-first');
    expect(agentManifest.networks.toolbox_router.hocon).toBe(
      '/networks/toolbox-router.network.json',
    );

    const network = JSON.parse(
      readFileSync(path.join(tmpDir, 'networks', 'toolbox-router.network.json'), 'utf8'),
    ) as {
      spec_version: string;
      name: string;
      front_man: string;
      nodes: Array<{ id: string; role: string }>;
      edges: Array<{ from: string; to: string }>;
    };
    expect(network.spec_version).toBe('wwaw-mvp-0.1');
    expect(network.name).toContain(siteConfig.name);
    expect(network.front_man).toBe('toolbox_coordinator');
    expect(network.nodes).toHaveLength(1 + CATEGORY_IDS.length);
    expect(network.edges).toHaveLength(CATEGORY_IDS.length);

    for (const wellKnownName of [
      'http-message-signatures-directory',
      'oauth-protected-resource',
      'oauth-authorization-server',
    ]) {
      const file = path.join(tmpDir, '.well-known', wellKnownName);
      expect(existsSync(file), wellKnownName).toBe(true);
      expect(() => JSON.parse(readFileSync(file, 'utf8'))).not.toThrow();
    }
  });
});

describe('llms.txt and llms-full.txt routes', () => {
  it('/llms.txt exposes OAW discovery links and execution tier privacy sections', async () => {
    const response = getLlmsTxt();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');

    const body = await response.text();
    expect(body).toContain(`# ${siteConfig.name}`);
    expect(body).toContain('## Agent & Machine Discovery');
    expect(body).toContain('## Execution Tiers & Privacy');
    expect(body).toContain('/llms-full.txt');
    expect(body).toContain('/openapi.json');
    expect(body).toContain('/.well-known/agent.json');
    expect(body).toContain('/.well-known/mcp.json');
    expect(body).toContain('/agent-manifest.json');
    expect(body).toContain('/schemas/tools/{category}/{slug}.json');
    expect(body).toContain('/_md/index.md');
  });

  it('/llms-full.txt lists all 12 categories and all 852 tools', async () => {
    const response = getLlmsFullTxt();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');

    const body = await response.text();
    expect(body).toContain(siteConfig.name);
    for (const categoryId of CATEGORY_IDS) {
      expect(body).toContain(`(/${categoryId}/,`);
    }
    for (const tool of allTools) {
      const id = toolId(tool);
      expect(body, id).toContain(`(\`${id}\`)`);
    }
  });
});

describe('ToolPage JSON-LD enrichment', () => {
  it('includes potentialAction and encodingFormat on WebApplication nodes', async () => {
    const DummyHost = () => null;

    const jsonFormatterTree = await ToolPage({
      category: 'code',
      params: Promise.resolve({ slug: 'json-formatter' }),
      Host: DummyHost,
    });
    const jsonFormatterLd = findJsonLdProps(jsonFormatterTree) as {
      '@graph': Array<Record<string, unknown>>;
    };
    const jsonApp = jsonFormatterLd['@graph'].find((node) => node['@type'] === 'WebApplication')!;
    expect(jsonApp.featureList).toEqual(getToolById('code/json-formatter')!.howItWorks);
    expect(jsonApp.encodingFormat).toContain('application/json');
    expect(jsonApp.potentialAction).toMatchObject({
      '@type': 'Action',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: absoluteUrl('/api/tools/code/json-formatter'),
        contentType: 'application/json',
        httpMethod: 'POST',
      },
    });
    expect((jsonApp.potentialAction as { input?: unknown[] }).input?.length).toBeGreaterThan(0);

    const decoderTree = await ToolPage({
      category: 'code',
      params: Promise.resolve({ slug: 'base64-decoder' }),
      Host: DummyHost,
    });
    const decoderLd = findJsonLdProps(decoderTree) as {
      '@graph': Array<Record<string, unknown>>;
    };
    const decoderApp = decoderLd['@graph'].find((node) => node['@type'] === 'WebApplication')!;
    const decoderInputs = (
      decoderApp.potentialAction as { input: Array<{ valueName: string; defaultValue: unknown }> }
    ).input;
    expect(decoderInputs.find((i) => i.valueName === 'mode')?.defaultValue).toBe('decode');

    const resizerTree = await ToolPage({
      category: 'image',
      params: Promise.resolve({ slug: 'image-resizer' }),
      Host: DummyHost,
    });
    const resizerLd = findJsonLdProps(resizerTree) as {
      '@graph': Array<Record<string, unknown>>;
    };
    const resizerApp = resizerLd['@graph'].find((node) => node['@type'] === 'WebApplication')!;
    expect(resizerApp.encodingFormat).toEqual(
      expect.arrayContaining(['image/png', 'image/jpeg', 'image/webp']),
    );
    expect(resizerApp.potentialAction).toMatchObject({
      '@type': 'Action',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: absoluteUrl('/image/image-resizer/'),
        contentType: 'application/json',
      },
    });
    expect(
      (resizerApp.potentialAction as { target: Record<string, unknown> }).target.httpMethod,
    ).toBeUndefined();
  });
});
