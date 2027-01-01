// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolError } from '@/lib/errors';
import { field, type Fields } from '@/lib/fields';
import { ToolRuntimeProvider, type ToolRuntime } from './tool-runtime';
import { useWebMcpTool, type WebMcpClient, type WebMcpToolSpec } from './webmcp';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type RegisteredDescriptor = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean };
  execute: (input: Record<string, unknown>, client?: WebMcpClient) => Promise<unknown>;
};

let root: Root;
let container: HTMLElement;

function makeRuntime(overrides: Partial<ToolRuntime> = {}): ToolRuntime {
  return {
    id: 'code/test-tool',
    title: 'Test Tool',
    host: 'code/test-tool',
    ...overrides,
  };
}

function Harness<F extends Fields>({
  spec,
  runtime,
}: {
  spec: WebMcpToolSpec<F> | null;
  runtime: ToolRuntime | null;
}) {
  return (
    <ToolRuntimeProvider value={runtime}>
      <HarnessInner spec={spec} />
    </ToolRuntimeProvider>
  );
}

function HarnessInner<F extends Fields>({ spec }: { spec: WebMcpToolSpec<F> | null }) {
  useWebMcpTool(spec);
  return null;
}

function installModelContextStub(opts: { withUnregisterMethod?: boolean } = {}) {
  const registered = new Map<string, RegisteredDescriptor>();
  const unregisterSpies = new Map<string, ReturnType<typeof vi.fn>>();
  const unregisterTool = vi.fn((name: string) => {
    registered.delete(name);
  });
  const registerTool = vi.fn((descriptor: RegisteredDescriptor) => {
    registered.set(descriptor.name, descriptor);
    if (opts.withUnregisterMethod === false) return undefined;
    const unregister = vi.fn(() => {
      registered.delete(descriptor.name);
    });
    unregisterSpies.set(descriptor.name, unregister);
    return { unregister };
  });

  Object.defineProperty(navigator, 'modelContext', {
    configurable: true,
    value: { registerTool, unregisterTool },
  });

  return { registered, registerTool, unregisterTool, unregisterSpies };
}

async function settle() {
  await act(async () => {
    await vi.dynamicImportSettled();
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete (navigator as unknown as Record<string, unknown>).modelContext;
  vi.restoreAllMocks();
});

describe('useWebMcpTool', () => {
  it('is a no-op when navigator.modelContext is absent', async () => {
    expect('modelContext' in navigator).toBe(false);

    const fields = { value: field.number('Value', 10) } satisfies Fields;
    const compute = vi.fn(() => ({
      sections: [{ kind: 'stats' as const, stats: [{ label: 'Result', value: '10' }] }],
    }));

    act(() => {
      root.render(
        <Harness
          runtime={makeRuntime({ id: 'calc/noop-tool', host: 'calc/noop-tool' })}
          spec={{ kind: 'calculator', fields, compute }}
        />,
      );
    });
    await settle();

    expect(compute).not.toHaveBeenCalled();
  });

  it('registers once, reads updated spec closures across re-renders, and unregisters on unmount', async () => {
    const stub = installModelContextStub();
    const fields = { amount: field.number('Amount', 5) } satisfies Fields;

    function ReRenderingHarness({ multiplier }: { multiplier: number }) {
      useWebMcpTool({
        kind: 'calculator',
        fields,
        compute: (values) => ({
          sections: [
            {
              kind: 'stats',
              stats: [{ label: 'Total', value: String(values.amount * multiplier) }],
            },
          ],
        }),
      });
      return <span data-mult={multiplier} />;
    }

    act(() => {
      root.render(
        <ToolRuntimeProvider value={makeRuntime({ id: 'calc/re-render', host: 'calc/re-render' })}>
          <ReRenderingHarness multiplier={2} />
        </ToolRuntimeProvider>,
      );
    });
    await settle();

    expect(stub.registerTool).toHaveBeenCalledTimes(1);
    const descriptor = stub.registered.get('fenix_calc_re_render');
    expect(descriptor).toBeDefined();
    expect(descriptor?.annotations).toEqual({ readOnlyHint: true });

    // Trigger multiple re-renders with new inline spec closures.
    act(() => {
      root.render(
        <ToolRuntimeProvider value={makeRuntime({ id: 'calc/re-render', host: 'calc/re-render' })}>
          <ReRenderingHarness multiplier={3} />
        </ToolRuntimeProvider>,
      );
    });
    await settle();
    act(() => {
      root.render(
        <ToolRuntimeProvider value={makeRuntime({ id: 'calc/re-render', host: 'calc/re-render' })}>
          <ReRenderingHarness multiplier={4} />
        </ToolRuntimeProvider>,
      );
    });
    await settle();

    expect(stub.registerTool).toHaveBeenCalledTimes(1);
    const result = (await descriptor!.execute({ amount: 5 })) as {
      readout: { sections: Array<{ kind: string; stats: Array<{ value: string }> }> };
      summary: string;
    };
    expect(result.readout.sections[0]?.stats[0]?.value).toBe('20');
    expect(result.summary).toContain('20');

    act(() => root.unmount());
    // Recreate root so afterEach unmount stays valid.
    root = createRoot(container);

    expect(stub.unregisterSpies.get('fenix_calc_re_render')).toHaveBeenCalledTimes(1);
    expect(stub.registered.size).toBe(0);
  });

  it('falls back to navigator.modelContext.unregisterTool when registerTool returns void', async () => {
    const stub = installModelContextStub({ withUnregisterMethod: false });
    const fields = { x: field.number('X', 1) } satisfies Fields;

    act(() => {
      root.render(
        <Harness
          runtime={makeRuntime({ id: 'calc/void-reg', host: 'calc/void-reg' })}
          spec={{
            kind: 'calculator',
            fields,
            compute: (v) => ({
              sections: [{ kind: 'stats', stats: [{ label: 'X', value: String(v.x) }] }],
            }),
          }}
        />,
      );
    });
    await settle();

    expect(stub.registerTool).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
    root = createRoot(container);

    expect(stub.unregisterTool).toHaveBeenCalledWith('fenix_calc_void_reg');
    expect(stub.registered.size).toBe(0);
  });

  it('executes CalculatorShell spec with preset initialValues', async () => {
    const stub = installModelContextStub();
    const fields = {
      bill: field.number('Bill', 50, { min: 0 }),
      tip: field.number('Tip', 15, { min: 0, max: 100, unit: '%' }),
    } satisfies Fields;

    act(() => {
      root.render(
        <Harness
          runtime={makeRuntime({
            id: 'business/tip-20',
            title: 'Tip 20%',
            host: 'business/tip',
            initialValues: { tip: 20 },
          })}
          spec={{
            kind: 'calculator',
            fields,
            compute: (v) => ({
              sections: [
                {
                  kind: 'stats',
                  stats: [{ label: 'Tip', value: ((v.bill * v.tip) / 100).toFixed(2) }],
                },
              ],
            }),
          }}
        />,
      );
    });
    await settle();

    const descriptor = stub.registered.get('fenix_business_tip_20')!;
    expect(descriptor.annotations).toEqual({ readOnlyHint: true });
    const optionsSchema = descriptor.inputSchema.properties as {
      options?: { properties?: { tip?: { default?: number } } };
    };
    expect(optionsSchema.options?.properties?.tip?.default).toBe(20);

    const output = (await descriptor.execute({ options: { bill: 100 } })) as {
      readout: {
        sections: Array<{ kind: string; stats: Array<{ label: string; value: string }> }>;
      };
      summary: string;
    };
    expect(output.readout.sections[0]?.stats[0]).toEqual({ label: 'Tip', value: '20.00' });
    expect(output.summary).toContain('20.00');
  });

  it('executes TextTransformShell spec and rejects missing required text', async () => {
    const stub = installModelContextStub();
    const fields = {
      upper: field.toggle('Uppercase', false),
    } satisfies Fields;

    act(() => {
      root.render(
        <Harness
          runtime={makeRuntime({ id: 'text/case', host: 'text/case' })}
          spec={{
            kind: 'text-transform',
            fields,
            transform: (input, options) => ({
              output: options.upper ? input.toUpperCase() : input.toLowerCase(),
              notice: { tone: 'ok', text: 'Transformed' },
            }),
          }}
        />,
      );
    });
    await settle();

    const descriptor = stub.registered.get('fenix_text_case')!;
    await expect(descriptor.execute({ text: '' })).rejects.toBeInstanceOf(ToolError);

    const res = await descriptor.execute({ text: 'Hello', options: { upper: true } });
    expect(res).toEqual({ output: 'HELLO', notice: { tone: 'ok', text: 'Transformed' } });
  });

  it('executes GeneratorShell spec and clamps count to bulk.max', async () => {
    const stub = installModelContextStub();
    const fields = {
      prefix: field.text('Prefix', 'id'),
    } satisfies Fields;

    act(() => {
      root.render(
        <Harness
          runtime={makeRuntime({ id: 'security/gen', host: 'security/gen' })}
          spec={{
            kind: 'generator',
            fields,
            bulk: { default: 2, max: 3 },
            generate: (options, index) => `${options.prefix}-${index}`,
          }}
        />,
      );
    });
    await settle();

    const descriptor = stub.registered.get('fenix_security_gen')!;
    const res = await descriptor.execute({ count: 99, options: { prefix: 'tok' } });
    expect(res).toEqual({
      results: ['tok-0', 'tok-1', 'tok-2'],
      joined: 'tok-0\ntok-1\ntok-2',
    });
  });

  it('executes InspectorShell spec for both text and file sources', async () => {
    const stub = installModelContextStub();

    act(() => {
      root.render(
        <Harness
          runtime={makeRuntime({ id: 'code/inspect-text', host: 'code/inspect-text' })}
          spec={{
            kind: 'inspector',
            source: 'text',
            inspect: (subject, _opts, ctx) => {
              expect(ctx.signal).toBeInstanceOf(AbortSignal);
              expect(typeof ctx.progress).toBe('function');
              return {
                sections: [
                  { kind: 'rows', rows: [{ label: 'Length', value: String(subject.text.length) }] },
                ],
              };
            },
          }}
        />,
      );
    });
    await settle();

    const textDescriptor = stub.registered.get('fenix_code_inspect_text')!;
    expect(await textDescriptor.execute({ text: 'abcdef' })).toEqual({
      readout: {
        sections: [{ kind: 'rows', rows: [{ label: 'Length', value: '6' }] }],
      },
    });

    act(() => {
      root.render(
        <Harness
          runtime={makeRuntime({ id: 'files/inspect-file', host: 'files/inspect-file' })}
          spec={{
            kind: 'inspector',
            source: 'file',
            inspect: async (subject) => ({
              sections: [
                {
                  kind: 'rows',
                  rows: [
                    { label: 'File', value: `${subject.file?.name}:${await subject.file?.text()}` },
                  ],
                },
              ],
            }),
          }}
        />,
      );
    });
    await settle();

    const fileDescriptor = stub.registered.get('fenix_files_inspect_file')!;
    expect(
      await fileDescriptor.execute({
        file: { name: 'note.txt', mimeType: 'text/plain', base64: btoa('hello') },
      }),
    ).toEqual({
      readout: {
        sections: [{ kind: 'rows', rows: [{ label: 'File', value: 'note.txt:hello' }] }],
      },
    });
  });

  it('executes FileConverterShell spec and gates download behind requestUserInteraction', async () => {
    const stub = installModelContextStub();
    const createObjectURL = vi.fn(() => 'blob:mock');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL,
      revokeObjectURL,
    });
    const confirmSpy = vi.spyOn(window, 'confirm');
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    act(() => {
      root.render(
        <Harness
          runtime={makeRuntime({ id: 'text/convert-each', host: 'text/convert-each' })}
          spec={{
            kind: 'file-converter',
            mode: 'each',
            convert: async (file) => ({
              name: `out-${file.name}`,
              blob: new Blob([(await file.text()).toUpperCase()], { type: 'text/plain' }),
            }),
          }}
        />,
      );
    });
    await settle();

    const eachDescriptor = stub.registered.get('fenix_text_convert_each')!;
    const inputPayload = {
      files: [{ name: 'a.txt', mimeType: 'text/plain', base64: btoa('abc') }],
    };

    // Without download: no confirmation prompt.
    const noDownload = (await eachDescriptor.execute(inputPayload)) as {
      outputs: Array<{ name: string; mimeType: string; size: number; base64: string }>;
    };
    expect(noDownload.outputs).toHaveLength(1);
    expect(noDownload.outputs[0]).toMatchObject({
      name: 'out-a.txt',
      mimeType: 'text/plain',
      size: 3,
      base64: btoa('ABC'),
    });
    expect(confirmSpy).not.toHaveBeenCalled();

    // With download: true and missing client -> denied.
    await expect(
      eachDescriptor.execute({ ...inputPayload, download: true }),
    ).rejects.toBeInstanceOf(ToolError);

    // With download: true and client declining -> denied.
    confirmSpy.mockReturnValueOnce(false);
    const decliningClient: WebMcpClient = {
      requestUserInteraction: vi.fn((cb) => Promise.resolve(cb())),
    };
    await expect(
      eachDescriptor.execute({ ...inputPayload, download: true }, decliningClient),
    ).rejects.toBeInstanceOf(ToolError);
    expect(decliningClient.requestUserInteraction).toHaveBeenCalledTimes(1);

    // With download: true and client confirming -> downloads & returns outputs.
    confirmSpy.mockReturnValueOnce(true);
    const confirmingClient: WebMcpClient = {
      requestUserInteraction: vi.fn((cb) => Promise.resolve(cb())),
    };
    const downloaded = (await eachDescriptor.execute(
      { ...inputPayload, download: true },
      confirmingClient,
    )) as { outputs: Array<{ name: string }> };
    expect(confirmingClient.requestUserInteraction).toHaveBeenCalledTimes(1);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    expect(downloaded.outputs[0]?.name).toBe('out-a.txt');

    // Combine mode enforces minFiles.
    act(() => {
      root.render(
        <Harness
          runtime={makeRuntime({ id: 'files/combine-two', host: 'files/combine-two' })}
          spec={{
            kind: 'file-converter',
            mode: 'combine',
            minFiles: 2,
            combine: async (files) => ({
              name: 'joined.txt',
              blob: new Blob([(await Promise.all(files.map((f) => f.text()))).join('+')], {
                type: 'text/plain',
              }),
            }),
          }}
        />,
      );
    });
    await settle();

    const combineDescriptor = stub.registered.get('fenix_files_combine_two')!;
    await expect(combineDescriptor.execute(inputPayload)).rejects.toBeInstanceOf(ToolError);
    const combined = (await combineDescriptor.execute({
      files: [
        { name: 'a.txt', mimeType: 'text/plain', base64: btoa('one') },
        { name: 'b.txt', mimeType: 'text/plain', base64: btoa('two') },
      ],
    })) as { outputs: Array<{ name: string; base64: string }> };
    expect(combined.outputs[0]?.base64).toBe(btoa('one+two'));
  });

  it('registers and executes VisualShell with exports/code, and skips preview-only VisualShell', async () => {
    const stub = installModelContextStub();
    const fields = {
      color: field.color('Color', '#ff0000'),
    } satisfies Fields;

    // Preview-only visual spec (no canvas, exports, or code) must NOT register.
    act(() => {
      root.render(
        <Harness
          runtime={makeRuntime({ id: 'design/preview-only', host: 'design/preview-only' })}
          spec={{
            kind: 'visual',
            fields,
          }}
        />,
      );
    });
    await settle();

    expect(stub.registerTool).not.toHaveBeenCalled();

    // Visual spec with code & exports registers and returns snippets + serialized exports.
    act(() => {
      root.render(
        <Harness
          runtime={makeRuntime({ id: 'design/svg-export', host: 'design/svg-export' })}
          spec={{
            kind: 'visual',
            fields,
            code: (values) => [
              { label: 'CSS', text: `color: ${values.color};`, filename: 'swatch.css' },
            ],
            exports: (values) => [
              {
                label: 'SVG',
                filename: 'swatch.svg',
                mime: 'image/svg+xml',
                build: () => `<svg fill="${values.color}"/>`,
              },
              {
                label: 'JSON Blob',
                filename: 'swatch.json',
                mime: 'application/json',
                build: () =>
                  new Blob([JSON.stringify({ color: values.color })], { type: 'application/json' }),
              },
            ],
          }}
        />,
      );
    });
    await settle();

    expect(stub.registerTool).toHaveBeenCalledTimes(1);
    const descriptor = stub.registered.get('fenix_design_svg_export')!;
    const result = (await descriptor.execute({ options: { color: '#00FF00' } })) as {
      snippets: Array<{ label: string; text: string; filename?: string }>;
      exports: Array<{
        label: string;
        filename: string;
        mimeType: string;
        text?: string;
        base64?: string;
      }>;
    };

    expect(result.snippets).toEqual([
      { label: 'CSS', text: 'color: #00ff00;', filename: 'swatch.css' },
    ]);
    expect(result.exports).toEqual([
      {
        label: 'SVG',
        filename: 'swatch.svg',
        mimeType: 'image/svg+xml',
        text: '<svg fill="#00ff00"/>',
      },
      {
        label: 'JSON Blob',
        filename: 'swatch.json',
        mimeType: 'application/json',
        size: 19,
        base64: btoa('{"color":"#00ff00"}'),
      },
    ]);
  });
});
