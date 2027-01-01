import { localZone } from '@/engines/time-zones';
import { ToolError } from '@/lib/errors';
import { resolveLimits, textLimitError } from '@/lib/limits';
import { calculationSummary, readoutText } from '@/lib/summary';
import { calculate as addSubtractDays } from '@/tools/calc/add-subtract-days/logic';
import { calculate as ageCalculator } from '@/tools/calc/age-calculator/logic';
import { calculate as aspectRatioCalculator } from '@/tools/calc/aspect-ratio-calculator/logic';
import {
  display as basicDisplay,
  initialState as basicInitialState,
  keyFromKeyboard as basicKeyFromKeyboard,
  plainValue as basicPlainValue,
  press as basicPress,
  type CalcState as BasicCalcState,
} from '@/tools/calc/basic-calculator/logic';
import { calculate as bigNumberCalculator } from '@/tools/calc/big-number-calculator/logic';
import { calculate as bitwiseCalculator } from '@/tools/calc/bitwise-calculator/logic';
import { bmiReadout } from '@/tools/calc/bmi-calculator/logic';
import { calculate as bodyFatCalculator } from '@/tools/calc/body-fat-calculator/logic';
import { calorieReadout } from '@/tools/calc/calorie-calculator/logic';
import { cookingReadout } from '@/tools/calc/cooking-converter/logic';
import { calculate as dateDifferenceCalculator } from '@/tools/calc/date-difference-calculator/logic';
import { calculate as dateFormatConverter } from '@/tools/calc/date-format-converter/logic';
import { calculate as dayOfWeekFinder } from '@/tools/calc/day-of-week-finder/logic';
import { roll as diceRoll } from '@/tools/calc/dice-roller/logic';
import { calculate as dueDateCalculator } from '@/tools/calc/due-date-calculator/logic';
import { calculate as durationCalculator } from '@/tools/calc/duration-calculator/logic';
import { costReadout as electricityCostReadout } from '@/tools/calc/electricity-cost-calculator/logic';
import { exponentReadout } from '@/tools/calc/exponent-root-calculator/logic';
import { factorialReadout } from '@/tools/calc/factorial-calculator/logic';
import { calculate as finalGradeCalculator } from '@/tools/calc/final-grade-calculator/logic';
import { fractionReadout } from '@/tools/calc/fraction-calculator/logic';
import { fuelReadout } from '@/tools/calc/fuel-cost-calculator/logic';
import { gcdLcmReadout } from '@/tools/calc/gcd-lcm-calculator/logic';
import { calculate as gpaCalculator } from '@/tools/calc/gpa-calculator/logic';
import { solveReadout as linearEquationReadout } from '@/tools/calc/linear-equation-solver/logic';
import { logarithmReadout } from '@/tools/calc/logarithm-calculator/logic';
import { calculate as matrixCalculator } from '@/tools/calc/matrix-calculator/logic';
import { moduloReadout } from '@/tools/calc/modulo-calculator/logic';
import { calculate as numberBaseConverter } from '@/tools/calc/number-base-converter/logic';
import { calculate as numberToWords } from '@/tools/calc/number-to-words/logic';
import { calculate as ohmsLaw } from '@/tools/calc/ohms-law/logic';
import { percentageReadout } from '@/tools/calc/percentage-calculator/logic';
import type { fields as percentageFields } from '@/tools/calc/percentage-calculator/options';
import { countReadout as permutationCombinationReadout } from '@/tools/calc/permutation-combination/logic';
import { primeReadout } from '@/tools/calc/prime-checker/logic';
import { buildCalendar, parseEvents } from '@/tools/calc/printable-calendar/logic';
import type { Options as CalendarOptions } from '@/tools/calc/printable-calendar/options';
import { probabilityReadout } from '@/tools/calc/probability-calculator/logic';
import { proportionReadout } from '@/tools/calc/proportion-calculator/logic';
import { quadraticReadout } from '@/tools/calc/quadratic-equation-solver/logic';
import { generateName as randomName } from '@/tools/calc/random-name-generator/logic';
import { drawNumbers as randomNumbers } from '@/tools/calc/random-number-generator/logic';
import { runPicker as randomPicker } from '@/tools/calc/random-picker/logic';
import { runTeams as randomTeams } from '@/tools/calc/random-team-generator/logic';
import { calculate as ratioCalculator } from '@/tools/calc/ratio-calculator/logic';
import { calculate as relativeTimeCalculator } from '@/tools/calc/relative-time-calculator/logic';
import { calculate as resistorColorCode } from '@/tools/calc/resistor-color-code/logic';
import { calculate as resolutionCalculator } from '@/tools/calc/resolution-calculator/logic';
import { calculate as romanNumeralConverter } from '@/tools/calc/roman-numeral-converter/logic';
import { roundingReadout } from '@/tools/calc/rounding-calculator/logic';
import {
  evaluateExpression as scientificEvaluate,
  type Answer as ScientificAnswer,
} from '@/tools/calc/scientific-calculator/logic';
import type { Options as ScientificOptions } from '@/tools/calc/scientific-calculator/options';
import { calculate as scientificCalculatorPro } from '@/tools/calc/scientific-calculator-pro/logic';
import { notationReadout as scientificNotationReadout } from '@/tools/calc/scientific-notation/logic';
import { shapeReadout } from '@/tools/calc/shape-area-volume/logic';
import { shoeReadout } from '@/tools/calc/shoe-size-converter/logic';
import { sigFigReadout } from '@/tools/calc/significant-figures/logic';
import { calculate as sleepCalculator } from '@/tools/calc/sleep-calculator/logic';
import { calculate as timeCalculator } from '@/tools/calc/time-calculator/logic';
import { calculate as timeCardCalculator } from '@/tools/calc/time-card-calculator/logic';
import { convert as timeZoneConvert } from '@/tools/calc/time-zone-converter/logic';
import { timestampReadout } from '@/tools/calc/timestamp-converter/logic';
import type { fields as timestampFields } from '@/tools/calc/timestamp-converter/options';
import { todayFacts, todayReadout } from '@/tools/calc/todays-date/logic';
import { triangleReadout } from '@/tools/calc/triangle-calculator/logic';
import { unitConverterReadout, type QuantityId } from '@/tools/calc/unit-converter/logic';
import { packsFromOptions, unitPriceReadout } from '@/tools/calc/unit-price-comparison/logic';
import { calculate as weekNumber } from '@/tools/calc/week-number/logic';
import { calculate as workingDaysCalculator } from '@/tools/calc/working-days-calculator/logic';
import { clockFace, parseZoneList } from '@/tools/calc/world-clock/logic';
import type { Options as WorldClockOptions } from '@/tools/calc/world-clock/options';
import { adaptCalculator, adaptCustom, adaptGenerator, resolveOptions } from '../adapters';
import type { ToolDispatcher } from '../types';

export const dispatchers: Record<string, ToolDispatcher> = {
  'calc/add-subtract-days': adaptCalculator(addSubtractDays as never),
  'calc/age-calculator': adaptCalculator(ageCalculator as never),
  'calc/aspect-ratio-calculator': adaptCalculator(aspectRatioCalculator as never),
  'calc/basic-calculator': adaptCustom((input, { tool }) => {
    const raw =
      input.text ?? (typeof input.options?.expression === 'string' ? input.options.expression : '');
    const limitErr = textLimitError(raw, resolveLimits(tool.limits, tool.accepts));
    if (limitErr) throw limitErr;

    let state: BasicCalcState = basicInitialState;
    for (const ch of raw) {
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') continue;
      const key = basicKeyFromKeyboard(ch);
      if (!key) {
        throw new ToolError(`Unsupported calculator key: "${ch}"`);
      }
      state = basicPress(state, key);
    }
    if (!raw.trim().endsWith('=')) {
      state = basicPress(state, { type: 'equals' });
    }
    const formatted = basicDisplay(state);
    const plain = basicPlainValue(state);
    return {
      display: formatted,
      value: plain,
      fault: state.fault,
      tape: state.tape,
      textSummary: plain,
    };
  }),
  'calc/big-number-calculator': adaptCalculator(bigNumberCalculator as never),
  'calc/bitwise-calculator': adaptCalculator(bitwiseCalculator as never),
  'calc/bmi-calculator': adaptCalculator(bmiReadout as never),
  'calc/body-fat-calculator': adaptCalculator(bodyFatCalculator as never),
  'calc/calorie-calculator': adaptCalculator(calorieReadout as never),
  'calc/cooking-converter': adaptCalculator(cookingReadout as never),
  'calc/date-difference-calculator': adaptCalculator(dateDifferenceCalculator as never),
  'calc/date-format-converter': adaptCalculator(dateFormatConverter as never),
  'calc/day-of-week-finder': adaptCalculator(dayOfWeekFinder as never),
  'calc/dice-roller': adaptGenerator((values) => diceRoll(values as never), {
    bulk: { default: 1, max: 100 },
  }),
  'calc/due-date-calculator': adaptCalculator(dueDateCalculator as never),
  'calc/duration-calculator': adaptCalculator(durationCalculator as never),
  'calc/electricity-cost-calculator': adaptCalculator(electricityCostReadout as never),
  'calc/exponent-root-calculator': adaptCalculator(exponentReadout as never),
  'calc/factorial-calculator': adaptCalculator(factorialReadout as never),
  'calc/final-grade-calculator': adaptCalculator(finalGradeCalculator as never),
  'calc/fraction-calculator': adaptCalculator(fractionReadout as never),
  'calc/fuel-cost-calculator': adaptCalculator(fuelReadout as never),
  'calc/gcd-lcm-calculator': adaptCalculator(gcdLcmReadout as never),
  'calc/gpa-calculator': adaptCalculator(gpaCalculator as never),
  'calc/linear-equation-solver': adaptCalculator(linearEquationReadout as never),
  'calc/logarithm-calculator': adaptCalculator(logarithmReadout as never),
  'calc/matrix-calculator': adaptCalculator(matrixCalculator as never),
  'calc/modulo-calculator': adaptCalculator(moduloReadout as never),
  'calc/number-base-converter': adaptCalculator(numberBaseConverter as never),
  'calc/number-to-words': adaptCalculator(numberToWords as never),
  'calc/ohms-law': adaptCalculator(ohmsLaw as never),
  'calc/percentage-calculator': adaptCalculator<typeof percentageFields>((v) => {
    switch (v.mode) {
      case 'of':
        return percentageReadout('of', v.ofPercent, v.ofTotal);
      case 'is-what':
        return percentageReadout('is-what', v.partValue, v.partTotal);
      case 'change':
        return percentageReadout('change', v.changeFrom, v.changeTo);
      case 'adjust':
        return percentageReadout('adjust', v.adjustValue, v.adjustPercent);
    }
  }),
  'calc/permutation-combination': adaptCalculator(permutationCombinationReadout as never),
  'calc/prime-checker': adaptCalculator(primeReadout as never),
  'calc/printable-calendar': adaptCustom((input, { tool, fields }) => {
    const values = resolveOptions(fields, tool, input.options) as unknown as CalendarOptions;
    const eventsText = input.text ?? '';
    const limitErr = textLimitError(eventsText, resolveLimits(tool.limits, tool.accepts));
    if (limitErr) throw limitErr;
    const events = eventsText.trim() ? parseEvents(eventsText) : [];
    const sheet = buildCalendar(values, events);
    return {
      ...sheet,
      textSummary: `${sheet.title} (${sheet.months.length} month(s), ${sheet.listed.length} listed event(s))`,
    };
  }),
  'calc/probability-calculator': adaptCalculator(probabilityReadout as never),
  'calc/proportion-calculator': adaptCalculator(proportionReadout as never),
  'calc/quadratic-equation-solver': adaptCalculator(quadraticReadout as never),
  'calc/random-name-generator': adaptGenerator((values) => randomName(values as never), {
    bulk: { default: 10, max: 1000 },
  }),
  'calc/random-number-generator': adaptGenerator((values) => randomNumbers(values as never), {
    bulk: false,
  }),
  'calc/random-picker': adaptGenerator((values) => randomPicker(values as never), {
    bulk: false,
  }),
  'calc/random-team-generator': adaptGenerator((values) => randomTeams(values as never), {
    bulk: false,
  }),
  'calc/ratio-calculator': adaptCalculator(ratioCalculator as never),
  'calc/relative-time-calculator': adaptCalculator(relativeTimeCalculator as never),
  'calc/resistor-color-code': adaptCalculator(resistorColorCode as never),
  'calc/resolution-calculator': adaptCalculator(resolutionCalculator as never),
  'calc/roman-numeral-converter': adaptCalculator(romanNumeralConverter as never),
  'calc/rounding-calculator': adaptCalculator(roundingReadout as never),
  'calc/scientific-calculator': adaptCustom(async (input, { tool, fields }) => {
    const values = resolveOptions(fields, tool, input.options) as unknown as ScientificOptions;
    const expression =
      input.text ?? (typeof input.options?.expression === 'string' ? input.options.expression : '');
    if (!expression.trim()) {
      throw new ToolError('Missing required "text" expression.');
    }
    const rawAns = input.options?.ans;
    const ans: ScientificAnswer | null =
      typeof rawAns === 'object' &&
      rawAns !== null &&
      typeof (rawAns as { re?: unknown }).re === 'number' &&
      typeof (rawAns as { im?: unknown }).im === 'number'
        ? (rawAns as ScientificAnswer)
        : null;
    const evaluation = await scientificEvaluate(expression, values.angle, ans);
    return {
      ...evaluation,
      textSummary: evaluation.text,
    };
  }),
  'calc/scientific-calculator-pro': adaptCalculator(scientificCalculatorPro as never),
  'calc/scientific-notation': adaptCalculator(scientificNotationReadout as never),
  'calc/shape-area-volume': adaptCalculator(shapeReadout as never),
  'calc/shoe-size-converter': adaptCalculator(shoeReadout as never),
  'calc/significant-figures': adaptCalculator(sigFigReadout as never),
  'calc/sleep-calculator': adaptCalculator(sleepCalculator as never),
  'calc/time-calculator': adaptCalculator(timeCalculator as never),
  'calc/time-card-calculator': adaptCalculator(timeCardCalculator as never),
  'calc/time-zone-converter': adaptCalculator(timeZoneConvert as never),
  'calc/timestamp-converter': adaptCalculator<typeof timestampFields>((v) =>
    timestampReadout(v.input),
  ),
  'calc/todays-date': adaptCustom((_input, { tool }) => {
    const facts = todayFacts(Date.now());
    const readout = todayReadout(facts);
    return {
      facts,
      readout,
      textSummary:
        calculationSummary({ title: tool.title, inputs: [], readout }) || readoutText(readout),
    };
  }),
  'calc/triangle-calculator': adaptCalculator(triangleReadout as never),
  'calc/unit-converter': adaptCalculator((values) => {
    const v = values as Record<string, unknown>;
    const kind = String(v.kind ?? 'length') as QuantityId;
    return unitConverterReadout(Number(v.value ?? 1), kind, String(v[kind] ?? ''));
  }),
  'calc/unit-price-comparison': adaptCalculator((values) => {
    const v = values as Record<string, unknown>;
    return unitPriceReadout(
      packsFromOptions(v as never),
      String(v.per ?? 'unit') as Parameters<typeof unitPriceReadout>[1],
    );
  }),
  'calc/week-number': adaptCalculator(weekNumber as never),
  'calc/working-days-calculator': adaptCalculator(workingDaysCalculator as never),
  'calc/world-clock': adaptCustom((input, { tool, fields }) => {
    const values = resolveOptions(fields, tool, input.options) as unknown as WorldClockOptions;
    const raw = input.text?.trim() ? input.text : values.zones;
    const zones = parseZoneList(raw);
    const viewer = localZone();
    const now = Date.now();
    const clocks = zones.map((zone) => clockFace(zone, now, viewer));
    return {
      viewerZone: viewer,
      clocks,
      textSummary: clocks.map((c) => `${c.city}: ${c.time} (${c.offset})`).join('\n'),
    };
  }),
};
