import type { Page } from '@playwright/test';
import { siteConfig } from '@/site.config';
import { s as certStrings } from '@/tools/security/certificate-decoder/strings';
import { expect, makePdf, openTool, pageSavedForOffline, test } from './support';

type RegisteredToolSnapshot = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean };
};

declare global {
  interface Window {
    __webmcpStub?: {
      registered: Record<string, RegisteredToolSnapshot>;
      unregistered: string[];
      invoke: (name: string, input: Record<string, unknown>) => Promise<unknown>;
    };
  }
}

async function installWebMcpStub(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const descriptors = new Map<
      string,
      {
        name: string;
        description: string;
        inputSchema: Record<string, unknown>;
        annotations?: { readOnlyHint?: boolean };
        execute: (
          input: Record<string, unknown>,
          client?: { requestUserInteraction?: (cb: () => unknown) => Promise<unknown> },
        ) => Promise<unknown> | unknown;
      }
    >();
    const registered: Record<string, RegisteredToolSnapshot> = {};
    const unregistered: string[] = [];

    const stub = {
      registered,
      unregistered,
      async invoke(name: string, input: Record<string, unknown>) {
        const tool = descriptors.get(name);
        if (!tool) throw new Error(`WebMCP tool not registered: ${name}`);
        return await tool.execute(input, {
          requestUserInteraction: async (cb) => await cb(),
        });
      },
    };
    window.__webmcpStub = stub;

    Object.defineProperty(navigator, 'modelContext', {
      configurable: true,
      value: {
        registerTool(descriptor: {
          name: string;
          description: string;
          inputSchema: Record<string, unknown>;
          annotations?: { readOnlyHint?: boolean };
          execute: (input: Record<string, unknown>) => Promise<unknown> | unknown;
        }) {
          descriptors.set(descriptor.name, descriptor);
          registered[descriptor.name] = {
            name: descriptor.name,
            description: descriptor.description,
            inputSchema: descriptor.inputSchema,
            annotations: descriptor.annotations,
          };
          return {
            unregister() {
              descriptors.delete(descriptor.name);
              delete registered[descriptor.name];
              unregistered.push(descriptor.name);
            },
          };
        },
        unregisterTool(name: string) {
          descriptors.delete(name);
          delete registered[name];
          unregistered.push(name);
        },
      },
    });
  });
}

async function waitForWebMcpTool(page: Page, name: string): Promise<RegisteredToolSnapshot> {
  await expect
    .poll(() =>
      page.evaluate((toolName) => Boolean(window.__webmcpStub?.registered[toolName]), name),
    )
    .toBe(true);
  const snapshot = await page.evaluate(
    (toolName) => window.__webmcpStub?.registered[toolName] ?? null,
    name,
  );
  if (!snapshot) throw new Error(`Missing WebMCP tool snapshot for ${name}`);
  return snapshot;
}

async function invokeWebMcpTool<T = unknown>(
  page: Page,
  name: string,
  input: Record<string, unknown>,
): Promise<T> {
  return (await page.evaluate(
    async ({ toolName, payload }) => await window.__webmcpStub!.invoke(toolName, payload),
    { toolName: name, payload: input },
  )) as T;
}

test.describe('Open Agentic Web (OAW)', () => {
  test('serves static OAW discovery, schema, OpenAPI, and markdown artifacts with expected MIME types', async ({
    request,
  }) => {
    const expectations: Array<[string, RegExp]> = [
      ['/llms.txt', /text\/plain/],
      ['/llms-full.txt', /text\/plain/],
      ['/openapi.json', /application\/json/],
      ['/.well-known/agent.json', /application\/json/],
      ['/.well-known/mcp.json', /application\/json/],
      [
        '/.well-known/http-message-signatures-directory',
        /application\/http-message-signatures-directory\+json/,
      ],
      ['/.well-known/oauth-protected-resource', /application\/json/],
      ['/.well-known/oauth-authorization-server', /application\/json/],
      ['/agent-manifest.json', /application\/json/],
      ['/networks/toolbox-router.network.json', /application\/json/],
      ['/_md/index.md', /text\/markdown/],
      ['/_md/code/json-formatter/index.md', /text\/markdown/],
      ['/schemas/tools/code/json-formatter.json', /application\/json/],
    ];

    for (const [artifactPath, mimePattern] of expectations) {
      const response = await request.get(artifactPath, { maxRedirects: 0 });
      expect(response.status(), artifactPath).toBe(200);
      expect(response.headers()['content-type'], artifactPath).toMatch(mimePattern);
    }

    const llms = await (await request.get('/llms.txt')).text();
    expect(llms).toContain(siteConfig.name);
    expect(llms).toContain('/llms-full.txt');
    expect(llms).toContain('/openapi.json');
    expect(llms).toContain('/.well-known/agent.json');
    expect(llms).toContain('/.well-known/mcp.json');
    expect(llms).toContain('/agent-manifest.json');

    const llmsFull = await (await request.get('/llms-full.txt')).text();
    expect(llmsFull).toContain(siteConfig.name);
    expect(llmsFull).toContain('code/json-formatter');
    expect(llmsFull).toContain('pdf/merge-pdf');

    const openapi = (await (await request.get('/openapi.json')).json()) as {
      openapi: string;
      paths: Record<string, unknown>;
    };
    expect(openapi.openapi).toBe('3.1.0');
    expect(openapi.paths['/mcp']).toBeDefined();
    expect(openapi.paths['/a2a']).toBeDefined();
    expect(openapi.paths['/api/tools/code/json-formatter']).toBeDefined();

    const agentCard = (await (await request.get('/.well-known/agent.json')).json()) as {
      name: string;
      url: string;
      skills: unknown[];
    };
    expect(agentCard.name).toBe(siteConfig.name);
    expect(agentCard.url).toMatch(/\/a2a$/);
    expect(agentCard.skills).toHaveLength(12);

    const mcpManifest = (await (await request.get('/.well-known/mcp.json')).json()) as {
      protocolVersion: string;
      name: string;
    };
    expect(mcpManifest.protocolVersion).toBe('2025-03-26');
    expect(mcpManifest.name).toBe(siteConfig.name);

    const agentManifest = (await (await request.get('/agent-manifest.json')).json()) as {
      spec_version: string;
      name: string;
    };
    expect(agentManifest.spec_version).toBe('wwaw-mvp-0.1');
    expect(agentManifest.name).toBe(siteConfig.name);

    const routerNetwork = (await (
      await request.get('/networks/toolbox-router.network.json')
    ).json()) as {
      front_man: string;
    };
    expect(routerNetwork.front_man).toBe('toolbox_coordinator');

    const homeMdRes = await request.get('/_md/index.md');
    expect(homeMdRes.headers()['vary']).toBe('Accept');
    expect(homeMdRes.headers()['content-signal']).toContain('ai-input=yes');
    expect(await homeMdRes.text()).toContain(siteConfig.name);

    const toolMd = await (await request.get('/_md/code/json-formatter/index.md')).text();
    expect(toolMd).toContain('toolId: "code/json-formatter"');

    const toolSchema = (await (
      await request.get('/schemas/tools/code/json-formatter.json')
    ).json()) as {
      $schema: string;
      'x-tool-id': string;
    };
    expect(toolSchema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(toolSchema['x-tool-id']).toBe('code/json-formatter');
  });

  test('registers and invokes WebMCP tools across all 6 shells while preserving ARIA roles and readiness', async ({
    page,
  }) => {
    await installWebMcpStub(page);

    // 1. TextTransformShell: code/json-formatter
    await openTool(page, 'code/json-formatter');
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(
      page.locator('[data-tool="code/json-formatter"] [data-tool-ready]'),
    ).toBeAttached();
    await waitForWebMcpTool(page, 'fenix_code_json_formatter');
    const jsonOut = await invokeWebMcpTool<{ output: string }>(page, 'fenix_code_json_formatter', {
      text: '{"b":1,"a":[true,null]}',
    });
    expect(jsonOut.output).toBe('{\n  "b": 1,\n  "a": [\n    true,\n    null\n  ]\n}');

    // Client-side SPA navigation unmounts the previous tool and invokes unregister().
    await page
      .getByRole('complementary', { name: 'Related tools' })
      .getByRole('link', { name: /CSV to JSON Converter/ })
      .click();
    await expect(page).toHaveURL(/\/data\/csv-json-converter\/$/);
    await waitForWebMcpTool(page, 'fenix_data_csv_json_converter');
    expect(await page.evaluate(() => window.__webmcpStub?.unregistered ?? [])).toContain(
      'fenix_code_json_formatter',
    );

    // 2. FileConverterShell: pdf/merge-pdf
    await openTool(page, 'pdf/merge-pdf');
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.locator('[data-tool="pdf/merge-pdf"] [data-tool-ready]')).toBeAttached();
    await waitForWebMcpTool(page, 'fenix_pdf_merge_pdf');
    const pdfA = (await makePdf(1)).toString('base64');
    const pdfB = (await makePdf(2)).toString('base64');
    const mergeOut = await invokeWebMcpTool<{
      outputs: Array<{ name: string; mimeType: string; size: number; base64: string }>;
    }>(page, 'fenix_pdf_merge_pdf', {
      files: [
        { name: 'a.pdf', mimeType: 'application/pdf', base64: pdfA },
        { name: 'b.pdf', mimeType: 'application/pdf', base64: pdfB },
      ],
    });
    expect(mergeOut.outputs).toHaveLength(1);
    expect(mergeOut.outputs[0]?.mimeType).toBe('application/pdf');
    expect(
      Buffer.from(mergeOut.outputs[0]!.base64, 'base64').subarray(0, 5).toString('ascii'),
    ).toBe('%PDF-');

    // 3. GeneratorShell: security/password-generator
    await openTool(page, 'security/password-generator');
    await expect(page.getByRole('main')).toBeVisible();
    await expect(
      page.locator('[data-tool="security/password-generator"] [data-tool-ready]'),
    ).toBeAttached();
    await waitForWebMcpTool(page, 'fenix_security_password_generator');
    const passOut = await invokeWebMcpTool<{ results: string[]; joined: string }>(
      page,
      'fenix_security_password_generator',
      { count: 2, options: { length: 16 } },
    );
    expect(passOut.results).toHaveLength(2);
    expect(passOut.results[0]).toHaveLength(16);

    // 4. CalculatorShell: calc/unit-converter
    await openTool(page, 'calc/unit-converter');
    await expect(page.getByRole('main')).toBeVisible();
    await expect(
      page.locator('[data-tool="calc/unit-converter"] [data-tool-ready]'),
    ).toBeAttached();
    const calcSnapshot = await waitForWebMcpTool(page, 'fenix_calc_unit_converter');
    expect(calcSnapshot.annotations).toEqual({ readOnlyHint: true });
    const calcOut = await invokeWebMcpTool<{ readout: unknown; summary: string }>(
      page,
      'fenix_calc_unit_converter',
      { options: { kind: 'length', value: 2, length: 'km' } },
    );
    expect(calcOut.summary).toMatch(/2,?000/);

    // 5. InspectorShell: security/certificate-decoder
    await openTool(page, 'security/certificate-decoder');
    await expect(page.getByRole('main')).toBeVisible();
    await expect(
      page.locator('[data-tool="security/certificate-decoder"] [data-tool-ready]'),
    ).toBeAttached();
    await waitForWebMcpTool(page, 'fenix_security_certificate_decoder');
    const certOut = await invokeWebMcpTool<{ readout: { sections: unknown[] } }>(
      page,
      'fenix_security_certificate_decoder',
      { text: certStrings.sample },
    );
    expect(certOut.readout.sections.length).toBeGreaterThan(0);

    // 6. VisualShell: social/qr-code-generator
    await openTool(page, 'social/qr-code-generator');
    await expect(page.getByRole('main')).toBeVisible();
    await expect(
      page.locator('[data-tool="social/qr-code-generator"] [data-tool-ready]'),
    ).toBeAttached();
    await waitForWebMcpTool(page, 'fenix_social_qr_code_generator');
    const qrOut = await invokeWebMcpTool<{
      width: number;
      height: number;
      outputs: Array<{ mimeType: string; size: number }>;
      exports: Array<{ filename: string; text?: string }>;
    }>(page, 'fenix_social_qr_code_generator', {
      options: { text: 'https://example.com' },
    });
    expect(qrOut.width).toBeGreaterThan(0);
    expect(qrOut.outputs[0]?.mimeType).toBe('image/png');
    expect(qrOut.outputs[0]?.size).toBeGreaterThan(0);
    expect(qrOut.exports[0]?.filename).toBe('qr-code.svg');
    expect(qrOut.exports[0]?.text).toContain('<svg');
  });

  test('registers and invokes covered popular custom-layout tools via WebMCP', async ({ page }) => {
    await installWebMcpStub(page);

    // text/text-diff
    await openTool(page, 'text/text-diff');
    await expect(page.locator('[data-tool="text/text-diff"] [data-tool-ready]')).toBeAttached();
    const diffSnapshot = await waitForWebMcpTool(page, 'fenix_text_text_diff');
    expect(diffSnapshot.annotations).toEqual({ readOnlyHint: true });
    const diffOut = await invokeWebMcpTool<{ sections?: unknown[] }>(page, 'fenix_text_text_diff', {
      original: 'alpha\nbeta',
      changed: 'alpha\ngamma',
    });
    expect(diffOut.sections?.length).toBeGreaterThan(0);

    // code/ai-token-counter
    await openTool(page, 'code/ai-token-counter');
    await expect(
      page.locator('[data-tool="code/ai-token-counter"] [data-tool-ready]'),
    ).toBeAttached();
    await waitForWebMcpTool(page, 'fenix_code_ai_token_counter');
    const tokenOut = await invokeWebMcpTool<{ tokens: unknown[]; summaryReport: string }>(
      page,
      'fenix_code_ai_token_counter',
      { text: 'Hello agentic web' },
    );
    expect(tokenOut.tokens.length).toBeGreaterThan(0);
    expect(tokenOut.summaryReport).toBeTruthy();

    // security/totp-generator
    await openTool(page, 'security/totp-generator');
    await expect(
      page.locator('[data-tool="security/totp-generator"] [data-tool-ready]'),
    ).toBeAttached();
    await waitForWebMcpTool(page, 'fenix_security_totp_generator');
    const totpOut = await invokeWebMcpTool<{ code: string; otpauth: string }>(
      page,
      'fenix_security_totp_generator',
      {
        options: { secret: 'JBSWY3DPEHPK3PXP' },
        timestamp: 1_700_000_000_000,
      },
    );
    expect(totpOut.code).toMatch(/^\d{6}$/);
    expect(totpOut.otpauth).toMatch(/^otpauth:\/\/totp\//);
  });

  test('active service worker bypasses Accept: text/markdown and OAW runtime/discovery paths', async ({
    page,
  }) => {
    await page.goto('/about/');
    await pageSavedForOffline(page);
    await expect
      .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
      .toBe(true);

    const intercepted: string[] = [];
    await page.route('**/mcp', async (route) => {
      intercepted.push('/mcp');
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true, bypassed: true } }),
      });
    });
    await page.route('**/?oaw_md_probe=1', async (route) => {
      intercepted.push('/?oaw_md_probe=1');
      const accept = route.request().headers()['accept'] ?? '';
      await route.fulfill({
        status: 200,
        contentType: 'text/markdown; charset=utf-8',
        headers: { Vary: 'Accept' },
        body: `# Markdown Probe\naccept=${accept}\n`,
      });
    });

    const result = await page.evaluate(async () => {
      const mdRes = await fetch('/_md/index.md', { headers: { Accept: 'text/markdown' } });
      const mdProbeRes = await fetch('/?oaw_md_probe=1', {
        headers: { Accept: 'text/markdown' },
      });
      const mcpRes = await fetch('/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
      });
      return {
        mdStatus: mdRes.status,
        mdType: mdRes.headers.get('content-type') ?? '',
        mdBody: await mdRes.text(),
        mdProbeStatus: mdProbeRes.status,
        mdProbeBody: await mdProbeRes.text(),
        mcpStatus: mcpRes.status,
        mcpJson: (await mcpRes.json()) as { result?: { bypassed?: boolean } },
      };
    });

    expect(result.mdStatus).toBe(200);
    expect(result.mdType).toContain('text/markdown');
    expect(result.mdBody).toContain(siteConfig.name);
    expect(result.mdProbeStatus).toBe(200);
    expect(result.mdProbeBody).toContain('accept=text/markdown');
    expect(result.mcpStatus).toBe(200);
    expect(result.mcpJson.result?.bypassed).toBe(true);
    expect(intercepted).toEqual(['/?oaw_md_probe=1', '/mcp']);
  });
});
