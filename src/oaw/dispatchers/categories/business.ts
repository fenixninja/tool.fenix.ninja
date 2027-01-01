import { emptyDraft, serializeDraft, type DocumentDraft } from '@/engines/business-docs';
import { buildLedgerPdf } from '@/engines/ledger-document';
import { encodeQr } from '@/engines/qr-matrix';
import { ToolError } from '@/lib/errors';
import { bytesToBlob } from '@/lib/files-basic';
import { resolveLimits, textLimitError } from '@/lib/limits';
import { calculate as amountInWords } from '@/tools/business/amount-in-words/logic';
import {
  barcodeToSvg,
  encodeBarcode,
  layoutBarcode,
} from '@/tools/business/barcode-generator/logic';
import type {
  Options as BarcodeOptions,
  fields as barcodeFields,
} from '@/tools/business/barcode-generator/options';
import { breakEvenReadout } from '@/tools/business/break-even-calculator/logic';
import { calculate as cagrCalculate } from '@/tools/business/cagr-calculator/logic';
import {
  computeForecast,
  exportForecast,
  getScenarioPreset,
  type CashFlowLine,
  type ScenarioPresetId,
} from '@/tools/business/cash-flow-forecast/logic';
import type { CurrencyCode, ExportFormat } from '@/tools/business/cash-flow-forecast/options';
import { commissionReadout } from '@/tools/business/commission-calculator/logic';
import { calculate as compoundInterestCalculate } from '@/tools/business/compound-interest-calculator/logic';
import { conversionReadout } from '@/tools/business/conversion-rate-calculator/logic';
import { cpcReadout } from '@/tools/business/cpc-calculator/logic';
import { cpmReadout } from '@/tools/business/cpm-calculator/logic';
import { ctrReadout } from '@/tools/business/ctr-calculator/logic';
import { formatAmounts } from '@/tools/business/currency-formatter/logic';
import type {
  Options as CurrencyFormatterOptions,
  fields as currencyFormatterFields,
} from '@/tools/business/currency-formatter/options';
import { depreciationReadout } from '@/tools/business/depreciation-calculator/logic';
import { discountReadout } from '@/tools/business/discount-calculator/logic';
import { eoqReadout } from '@/tools/business/eoq-calculator/logic';
import { freelanceReadout } from '@/tools/business/freelance-rate-calculator/logic';
import { inspectIbans } from '@/tools/business/iban-validator/logic';
import { inflationReadout } from '@/tools/business/inflation-calculator/logic';
import { buildDocument } from '@/tools/business/invoice-generator/logic';
import type { Options as InvoiceGeneratorOptions } from '@/tools/business/invoice-generator/options';
import { loanReadout } from '@/tools/business/loan-calculator/logic';
import type { fields as loanFields } from '@/tools/business/loan-calculator/options';
import { calculate as mortgageCalculate } from '@/tools/business/mortgage-calculator/logic';
import { agreementToText, buildAgreement } from '@/tools/business/nda-generator/agreement';
import { agreementToDocx, agreementToPdf } from '@/tools/business/nda-generator/export';
import type {
  Options as NdaOptions,
  fields as ndaFields,
} from '@/tools/business/nda-generator/options';
import { netWorthReadout } from '@/tools/business/net-worth-calculator/logic';
import { npvReadout } from '@/tools/business/npv-irr-calculator/logic';
import { paybackReadout } from '@/tools/business/payback-period-calculator/logic';
import {
  buildPolicy,
  toHtmlDocument,
  toMarkdown as policyToMarkdown,
  toPlainText as policyToPlainText,
} from '@/tools/business/privacy-policy-generator/logic';
import type {
  Options as PrivacyPolicyOptions,
  fields as privacyPolicyFields,
} from '@/tools/business/privacy-policy-generator/options';
import { marginReadout } from '@/tools/business/profit-margin-calculator/logic';
import { revenueReadout } from '@/tools/business/revenue-calculator/logic';
import { roasReadout } from '@/tools/business/roas-calculator/logic';
import { roiReadout } from '@/tools/business/roi-calculator/logic';
import { calculate as ruleOf72Calculate } from '@/tools/business/rule-of-72/logic';
import { saasReadout } from '@/tools/business/saas-metrics-calculator/logic';
import { payReadout } from '@/tools/business/salary-converter/logic';
import { calculate as savingsGoalCalculate } from '@/tools/business/savings-goal-calculator/logic';
import { calculate as simpleInterestCalculate } from '@/tools/business/simple-interest-calculator/logic';
import { splitReadout } from '@/tools/business/split-bill-calculator/logic';
import {
  buildInvoice,
  fileStem,
  invoiceCsv,
  invoiceDocument,
  invoiceReadout,
} from '@/tools/business/timesheet-to-invoice/logic';
import type { Options as TimesheetOptions } from '@/tools/business/timesheet-to-invoice/options';
import { tipReadout } from '@/tools/business/tip-calculator/logic';
import { inspectVatNumbers } from '@/tools/business/vat-number-validator/logic';
import { taxReadout } from '@/tools/business/vat-sales-tax-calculator/logic';
import { qrToSvg } from '@/engines/qr-matrix';
import { vcardFile, vcardPayload } from '@/tools/business/vcard-qr-code/logic';
import type {
  Options as VcardOptions,
  fields as vcardFields,
} from '@/tools/business/vcard-qr-code/options';
import {
  adaptCalculator,
  adaptCustom,
  adaptInspector,
  adaptTextTransform,
  adaptVisual,
  encodeRemoteFile,
  resolveOptions,
} from '../adapters';
import type { ToolDispatcher } from '../types';

export const dispatchers: Record<string, ToolDispatcher> = {
  'business/amount-in-words': adaptCalculator(amountInWords),

  'business/barcode-generator': adaptVisual<typeof barcodeFields>({
    code: (values: BarcodeOptions) => [
      {
        label: 'SVG',
        text: barcodeToSvg(
          layoutBarcode(encodeBarcode(values.format, values.value), values),
          values,
        ),
        filename: `barcode-${values.format}.svg`,
      },
    ],
    exports: (values: BarcodeOptions) => [
      {
        label: 'Download SVG',
        filename: `barcode-${values.format}.svg`,
        mime: 'image/svg+xml',
        build: () =>
          barcodeToSvg(layoutBarcode(encodeBarcode(values.format, values.value), values), values),
      },
    ],
  }),

  'business/break-even-calculator': adaptCalculator(breakEvenReadout),
  'business/cagr-calculator': adaptCalculator(cagrCalculate),

  'business/cash-flow-forecast': adaptCustom((input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as Record<string, unknown>;
    const rawOpts = input.options ?? {};
    const scenarioId =
      rawOpts.scenario === 'agency' || rawOpts.scenario === 'retail' ? rawOpts.scenario : 'saas';
    const preset = getScenarioPreset(scenarioId as ScenarioPresetId);
    const startingCash =
      typeof options.startingCash === 'number' ? options.startingCash : preset.startingCash;
    const horizonStr = String(options.horizon ?? preset.horizon);
    const horizonMonths = Number.parseInt(horizonStr, 10) || 12;
    const currency = (
      typeof options.currency === 'string' ? options.currency : 'USD'
    ) as CurrencyCode;
    const format = (
      typeof rawOpts.exportFormat === 'string' ? rawOpts.exportFormat : 'json'
    ) as ExportFormat;
    const lines = Array.isArray(rawOpts.lines) ? (rawOpts.lines as CashFlowLine[]) : preset.lines;
    const summary = computeForecast(startingCash, horizonMonths, lines);
    const exported = exportForecast(summary, currency, format);
    return {
      data: summary,
      textSummary: exported,
    };
  }),

  'business/commission-calculator': adaptCalculator(commissionReadout),
  'business/compound-interest-calculator': adaptCalculator(compoundInterestCalculate),
  'business/conversion-rate-calculator': adaptCalculator(conversionReadout),
  'business/cpc-calculator': adaptCalculator(cpcReadout),
  'business/cpm-calculator': adaptCalculator(cpmReadout),
  'business/ctr-calculator': adaptCalculator(ctrReadout),

  'business/currency-formatter': adaptTextTransform<typeof currencyFormatterFields>(
    (input, options: CurrencyFormatterOptions) => formatAmounts(input, options),
  ),

  'business/depreciation-calculator': adaptCalculator(depreciationReadout),
  'business/discount-calculator': adaptCalculator(discountReadout),
  'business/eoq-calculator': adaptCalculator(eoqReadout),
  'business/freelance-rate-calculator': adaptCalculator(freelanceReadout),

  'business/iban-validator': adaptInspector(({ text }) => inspectIbans(text), { source: 'text' }),
  'business/inflation-calculator': adaptCalculator(inflationReadout),

  'business/invoice-generator': adaptCustom((input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as InvoiceGeneratorOptions;
    const rawOpts = input.options ?? {};
    const draft: DocumentDraft =
      rawOpts.draft && typeof rawOpts.draft === 'object' && !Array.isArray(rawOpts.draft)
        ? { ...emptyDraft(), ...(rawOpts.draft as Partial<DocumentDraft>) }
        : emptyDraft();
    const view = buildDocument({
      kind: options.kind,
      taxMode: options.taxMode,
      currency: options.currency,
      draft,
    });
    const draftJson = serializeDraft({
      kind: options.kind,
      taxMode: options.taxMode,
      currency: options.currency,
      draft,
    });
    return {
      data: { view, draftJson },
      textSummary: draftJson,
    };
  }),

  'business/loan-calculator': adaptCalculator<typeof loanFields>(loanReadout),
  'business/mortgage-calculator': adaptCalculator(mortgageCalculate),

  'business/nda-generator': adaptVisual<typeof ndaFields>({
    code: (values: NdaOptions) => [
      {
        label: 'Plain text',
        text: agreementToText(buildAgreement(values)),
        filename: values.kind === 'mutual' ? 'mutual-nda.txt' : 'nda.txt',
      },
    ],
    exports: (values: NdaOptions) => {
      const stem = values.kind === 'mutual' ? 'mutual-nda' : 'nda';
      return [
        {
          label: 'Download Word (.docx)',
          filename: `${stem}.docx`,
          mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          build: async () => await agreementToDocx(buildAgreement(values)),
        },
        {
          label: 'Download PDF',
          filename: `${stem}.pdf`,
          mime: 'application/pdf',
          build: async () => await agreementToPdf(buildAgreement(values), values.pageSize),
        },
        {
          label: 'Download Text',
          filename: `${stem}.txt`,
          mime: 'text/plain',
          build: () => agreementToText(buildAgreement(values)),
        },
      ];
    },
  }),

  'business/net-worth-calculator': adaptCalculator(netWorthReadout),
  'business/npv-irr-calculator': adaptCalculator(npvReadout),
  'business/payback-period-calculator': adaptCalculator(paybackReadout),

  'business/privacy-policy-generator': adaptVisual<typeof privacyPolicyFields>({
    code: (values: PrivacyPolicyOptions) => {
      const { policy } = buildPolicy(values, new Date());
      return [
        { label: 'Markdown', text: policyToMarkdown(policy), filename: 'privacy-policy.md' },
        { label: 'Plain text', text: policyToPlainText(policy), filename: 'privacy-policy.txt' },
      ];
    },
    exports: (values: PrivacyPolicyOptions) => [
      {
        label: 'Download HTML',
        filename: 'privacy-policy.html',
        mime: 'text/html',
        build: () => toHtmlDocument(buildPolicy(values, new Date()).policy),
      },
    ],
  }),

  'business/profit-margin-calculator': adaptCalculator(marginReadout),
  'business/revenue-calculator': adaptCalculator(revenueReadout),
  'business/roas-calculator': adaptCalculator(roasReadout),
  'business/roi-calculator': adaptCalculator(roiReadout),
  'business/rule-of-72': adaptCalculator(ruleOf72Calculate),
  'business/saas-metrics-calculator': adaptCalculator(saasReadout),
  'business/salary-converter': adaptCalculator(payReadout),
  'business/savings-goal-calculator': adaptCalculator(savingsGoalCalculate),
  'business/simple-interest-calculator': adaptCalculator(simpleInterestCalculate),
  'business/split-bill-calculator': adaptCalculator(splitReadout),

  'business/timesheet-to-invoice': adaptCustom(async (input, { tool, fields, signal }) => {
    const text = typeof input.text === 'string' ? input.text : '';
    if (!text.trim()) throw new ToolError('Missing required "text" timesheet entries.');
    const err = textLimitError(text, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const options = resolveOptions(fields, tool, input.options) as TimesheetOptions;
    const invoice = buildInvoice(options, text, new Date());
    const readout = invoiceReadout(invoice, options);
    const doc = invoiceDocument(invoice, options);
    const stem = fileStem(invoice, options);
    const pdfBytes = await buildLedgerPdf(doc);
    signal.throwIfAborted();
    const csv = invoiceCsv(invoice, options);
    const outputs = await Promise.all([
      encodeRemoteFile({
        name: `${stem}.pdf`,
        blob: bytesToBlob(pdfBytes, 'application/pdf'),
      }),
      encodeRemoteFile({
        name: `${stem}.csv`,
        blob: bytesToBlob(new TextEncoder().encode(csv), 'text/csv'),
      }),
    ]);
    return {
      data: {
        entryCount: invoice.entryCount,
        minutes: invoice.minutes,
        issued: invoice.issued,
        due: invoice.due,
        readout,
        csv,
      },
      outputs,
      textSummary: readout.summary?.text ?? `${stem}.pdf`,
    };
  }),

  'business/tip-calculator': adaptCalculator(tipReadout),

  'business/vat-number-validator': adaptInspector(({ text }) => inspectVatNumbers(text), {
    source: 'text',
  }),

  'business/vat-sales-tax-calculator': adaptCalculator(taxReadout),

  'business/vcard-qr-code': adaptVisual<typeof vcardFields>({
    code: (values: VcardOptions) => [
      {
        label: 'vCard (.vcf)',
        text: vcardFile(values),
        filename: 'contact.vcf',
      },
    ],
    exports: (values: VcardOptions) => [
      {
        label: 'Download vCard (.vcf)',
        filename: 'contact.vcf',
        mime: 'text/vcard',
        build: () => vcardFile(values),
      },
      {
        label: 'Download QR SVG',
        filename: 'contact-qr-code.svg',
        mime: 'image/svg+xml',
        build: () =>
          qrToSvg(encodeQr(vcardPayload(values), values.errorCorrection), {
            margin: 4,
            pixels: values.size,
          }),
      },
    ],
  }),
};
