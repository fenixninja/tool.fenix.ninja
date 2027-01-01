import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  RemoteTierError,
  dispatchTool,
  getDispatcherForTool,
  hasDispatcher,
  type RemoteFileInput,
  type RemoteToolInput,
} from './index';

async function makeMinimalPdf(pageCount = 1): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) {
    doc.addPage([200, 300]);
  }
  return await doc.save();
}

function asRemoteFile(
  name: string,
  bytes: Uint8Array | string,
  mimeType?: string,
): RemoteFileInput {
  const raw = typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : Buffer.from(bytes);
  return {
    name,
    ...(mimeType ? { mimeType } : {}),
    base64: raw.toString('base64'),
  };
}

describe('dispatchTool', () => {
  it('smoke-tests Tier A shell-adapted and custom-adapter tools across all categories', async () => {
    const cases: Array<{
      id: string;
      input: RemoteToolInput;
      assert?: (result: Awaited<ReturnType<typeof dispatchTool>>) => void;
    }> = [
      // business
      {
        id: 'business/tip-calculator',
        input: { options: { bill: 84.5, tipPercent: 20 } },
        assert: (res) => {
          expect(res.textSummary).toContain('16.90');
        },
      },
      {
        id: 'business/cash-flow-forecast',
        input: { options: { startingCash: 10_000, horizon: '6', scenario: 'saas' } },
        assert: (res) => {
          expect(res.textSummary).toBeTruthy();
        },
      },
      // calc
      {
        id: 'calc/unit-converter',
        input: { options: { kind: 'length', value: 2, length: 'km' } },
        assert: (res) => {
          expect(res.textSummary).toMatch(/2,?000/);
        },
      },
      {
        id: 'calc/basic-calculator',
        input: { text: '6*7=' },
        assert: (res) => {
          expect((res.data as { value?: string }).value).toBe('42');
        },
      },
      // code
      {
        id: 'code/json-formatter',
        input: { text: '{"b":1,"a":[true,null]}' },
        assert: (res) => {
          expect((res.data as { output?: string }).output).toBe(
            '{\n  "b": 1,\n  "a": [\n    true,\n    null\n  ]\n}',
          );
        },
      },
      {
        id: 'code/ai-token-counter',
        input: { text: 'Hello agentic web world!' },
        assert: (res) => {
          expect(res.textSummary).toBeTruthy();
        },
      },
      // data
      {
        id: 'data/csv-formatter',
        input: { text: 'name,age\nAda,36\nGrace,85' },
        assert: (res) => {
          expect((res.data as { output?: string }).output).toContain('Ada');
        },
      },
      {
        id: 'data/json-diff',
        input: { options: { original: '{"a":1}', changed: '{"a":2}' } },
        assert: (res) => {
          expect(res.textSummary).toBeTruthy();
        },
      },
      // design
      {
        id: 'design/color-converter',
        input: { options: { color: '#336699' } },
        assert: (res) => {
          expect(res.textSummary?.toLowerCase()).toContain('336699');
        },
      },
      {
        id: 'design/css-grid-generator',
        input: {},
        assert: (res) => {
          expect(res.textSummary).toContain('grid');
        },
      },
      // files
      {
        id: 'files/mime-type-lookup',
        input: { text: 'application/json' },
        assert: (res) => {
          expect(res.textSummary).toBeTruthy();
        },
      },
      {
        id: 'files/ics-calendar-tool',
        input: {
          options: {
            mode: 'create',
            draft: {
              summary: 'OAW Review',
              startDate: '2026-07-01',
              startTime: '10:00',
              endDate: '2026-07-01',
              endTime: '11:00',
            },
          },
        },
        assert: (res) => {
          expect(res.textSummary).toContain('BEGIN:VCALENDAR');
          expect(res.outputs?.[0]?.name).toMatch(/\.ics$/);
        },
      },
      // image (Tier A)
      {
        id: 'image/placeholder-image-generator',
        input: { options: { width: 320, height: 180 } },
        assert: (res) => {
          expect(res.outputs?.[0]?.mimeType).toBe('image/svg+xml');
        },
      },
      {
        id: 'image/image-prompt-builder',
        input: { text: 'neon origami owl' },
        assert: (res) => {
          expect(res.textSummary).toContain('neon origami owl');
        },
      },
      // media (Tier A)
      {
        id: 'media/subtitle-converter',
        input: { text: '1\n00:00:01,000 --> 00:00:02,000\nHello world\n' },
        assert: (res) => {
          expect((res.data as { output?: string }).output).toContain('Hello world');
        },
      },
      {
        id: 'media/tap-tempo',
        input: {},
        assert: (res) => {
          expect(res.textSummary).toContain('BPM');
        },
      },
      // security
      {
        id: 'security/password-generator',
        input: { count: 3, options: { length: 16 } },
        assert: (res) => {
          const results = (res.data as { results?: string[] }).results;
          expect(results).toHaveLength(3);
          expect(results?.[0]).toHaveLength(16);
        },
      },
      {
        id: 'security/encrypted-share-link',
        input: { text: 'zero-upload note' },
        assert: (res) => {
          expect(res.textSummary).toBeTruthy();
        },
      },
      // social
      {
        id: 'social/qr-code-generator',
        input: { options: { text: 'https://example.com' } },
        assert: (res) => {
          expect(res.outputs?.[0]?.mimeType).toBe('image/svg+xml');
        },
      },
      {
        id: 'social/fancy-text-generator',
        input: { text: 'Hello' },
        assert: (res) => {
          expect(res.textSummary).toBeTruthy();
        },
      },
      // text
      {
        id: 'text/case-converter',
        input: { text: 'hello world', options: { style: 'upper' } },
        assert: (res) => {
          expect((res.data as { output?: string }).output).toBe('HELLO WORLD');
        },
      },
      {
        id: 'text/text-diff',
        input: { options: { original: 'line1\nline2', changed: 'line1\nline3' } },
        assert: (res) => {
          expect(res.textSummary).toBeTruthy();
        },
      },
    ];

    for (const item of cases) {
      const result = await dispatchTool(item.id, item.input);
      expect(result.ok, item.id).toBe(true);
      expect(result.tier, item.id).toBe('isomorphic');
      item.assert?.(result);
    }
  });

  it('resolves preset tools to their host and applies preset.values', async () => {
    expect(await hasDispatcher('code/base64-decoder')).toBe(true);
    const encoded = Buffer.from('agentic web', 'utf8').toString('base64');
    const result = await dispatchTool('code/base64-decoder', { text: encoded });
    expect(result.ok).toBe(true);
    expect(result.tier).toBe('isomorphic');
    expect((result.data as { output?: string }).output).toBe('agentic web');
  });

  it('executes Node-feasible Tier B tools across pdf, data, and security', async () => {
    // pdf/merge-pdf
    const pdfA = await makeMinimalPdf(1);
    const pdfB = await makeMinimalPdf(2);
    const merged = await dispatchTool('pdf/merge-pdf', {
      files: [
        asRemoteFile('a.pdf', pdfA, 'application/pdf'),
        asRemoteFile('b.pdf', pdfB, 'application/pdf'),
      ],
    });
    expect(merged.ok).toBe(true);
    expect(merged.tier).toBe('worker-wasm');
    expect(merged.outputs).toHaveLength(1);
    expect(merged.outputs?.[0]?.mimeType).toBe('application/pdf');
    const mergedDoc = await PDFDocument.load(Buffer.from(merged.outputs![0]!.base64, 'base64'));
    expect(mergedDoc.getPageCount()).toBe(3);

    // pdf/pdf-page-counter
    const counted = await dispatchTool('pdf/pdf-page-counter', {
      file: asRemoteFile('two-pages.pdf', pdfB, 'application/pdf'),
    });
    expect(counted.ok).toBe(true);
    expect(counted.tier).toBe('worker-wasm');
    expect(counted.textSummary).toContain('2');
    const countPayload = counted.data as {
      data?: { results?: Array<{ count?: { pages?: number } }> };
    };
    expect(countPayload.data?.results?.[0]?.count?.pages).toBe(2);

    // data/csv-to-xlsx
    const xlsx = await dispatchTool('data/csv-to-xlsx', {
      files: [asRemoteFile('scores.csv', 'name,score\nAda,100\nGrace,98\n', 'text/csv')],
    });
    expect(xlsx.ok).toBe(true);
    expect(xlsx.tier).toBe('worker-wasm');
    expect(xlsx.outputs).toHaveLength(1);
    expect(xlsx.outputs?.[0]?.name).toMatch(/\.xlsx$/);
    expect(xlsx.outputs?.[0]?.size).toBeGreaterThan(0);

    // security/password-strength-checker
    const strength = await dispatchTool('security/password-strength-checker', {
      text: 'correct-horse-battery-staple-99!',
    });
    expect(strength.ok).toBe(true);
    expect(strength.tier).toBe('worker-wasm');
    expect(strength.textSummary).toBeTruthy();
  });

  it('rejects Tier C tools with 403 and unsupported Tier B tools with 501', async () => {
    for (const tierCId of ['image/image-resizer', 'media/audio-trimmer']) {
      expect(await hasDispatcher(tierCId), tierCId).toBe(false);
      expect(await getDispatcherForTool(tierCId), tierCId).toBeNull();
      await expect(dispatchTool(tierCId, {})).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof RemoteTierError &&
          error.status === 403 &&
          error.code === 'browser_only_tier_c',
      );
    }

    expect(await hasDispatcher('pdf/protect-pdf')).toBe(false);
    expect(await getDispatcherForTool('pdf/protect-pdf')).toBeNull();
    await expect(dispatchTool('pdf/protect-pdf', {})).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof RemoteTierError &&
        error.status === 501 &&
        error.code === 'remote_adapter_unsupported',
    );

    await expect(dispatchTool('code/no-such-tool', {})).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof RemoteTierError && error.status === 404 && error.code === 'tool_not_found',
    );
  });
});
