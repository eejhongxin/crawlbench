export const presets = [
  { slug: 'docs-rag', name: 'Docs RAG', jsPct: 15, stealthPct: 5 },
  { slug: 'balanced-agent', name: 'Balanced Agent', jsPct: 30, stealthPct: 10 },
  { slug: 'heavy-spa', name: 'Heavy JS SPA', jsPct: 70, stealthPct: 10 },
  { slug: 'antibot-ecom', name: 'Anti-Bot E-Commerce', jsPct: 30, stealthPct: 60 },
] as const;
export const balanced = presets[1];
export type Mix = { jsPct: number; stealthPct: number };

interface Plan {
  name: string;
  monthly_usd: number;
  included_credits?: number;
  included_tokens?: number;
  unit_label?: string;
  unit_note?: string;
  unit_price_per_1k_credits_usd?: number;
  unit_price_per_1k_requests_usd?: number;
  unit_price_per_cu_usd?: number;
  assumed_avg_tokens_per_page?: number;
  unit_price_per_1m_tokens_usd?: number;
  assumed_monthly_js_capacity?: number;
  unit_price_per_credit_usd?: number;
  payg_per_credit_usd?: number;
}

type Rates = { static: number; js_render: number; stealth_antibot: number };
export interface Pricing {
  billing_model: 'credit_multiplier' | 'credit_per_page' | 'flat_cpm' | 'compute_unit'
    | 'output_tokens' | 'credit_per_batch' | 'self_hosted_infra';
  reference_plan: Plan;
  charges_on_http_error: boolean;
  multipliers: Rates & Record<string, number>;
  cost_per_1k_pages_usd: Rates & { advertised_base: number };
}

function rates(provider: Pricing, avgTokens?: number | null) {
  const { reference_plan: plan, multipliers: m, billing_model: model } = provider;
  let base: number;
  switch (model) {
    case 'credit_multiplier':
    case 'credit_per_page': base = plan.unit_price_per_1k_credits_usd!; break;
    case 'flat_cpm': base = plan.unit_price_per_1k_requests_usd!; break;
    case 'compute_unit': base = plan.unit_price_per_cu_usd!; break;
    case 'output_tokens':
      base = (avgTokens ?? plan.assumed_avg_tokens_per_page!) * plan.unit_price_per_1m_tokens_usd! / 1000;
      break;
    case 'credit_per_batch':
      // Five successful URLs per batch, using the unrounded credit price.
      base = 200 * plan.monthly_usd / plan.included_credits!;
      break;
    case 'self_hosted_infra': {
      const js = 1000 * plan.monthly_usd / plan.assumed_monthly_js_capacity!;
      return [js / m.js_render, js, provider.cost_per_1k_pages_usd.stealth_antibot];
    }
    default: throw new Error(`Unknown billing model ${model}`);
  }
  return [base * m.static, base * m.js_render, base * m.stealth_antibot];
}

// Match Python's round-to-even at a decimal tie. toFixed otherwise rounds the
// original binary float directly, without an extra scaling/rounding step.
export function roundEven(value: number, digits = 0) {
  const scaled = value * 2 ** (digits + 1);
  if (Number.isSafeInteger(scaled) && scaled % 4 === 1) {
    return Math.floor(value * 10 ** digits) / 10 ** digits;
  }
  return Number(value.toFixed(digits));
}

export function calculateProviderWorkloadCost(
  provider: Pricing, monthlyPages: number, jsPct: number, stealthPct: number,
  avgTokensPerPage?: number | null, successRate = 1,
  retryMultiplier = 1, llmInputUsdPer1m = 0,
  medianTokensPerPage?: number | null, meanTokensPerPage?: number | null,
) {
  if (!Number.isInteger(monthlyPages) || monthlyPages < 0) throw new RangeError('Invalid page count');
  if (avgTokensPerPage != null && (!Number.isFinite(avgTokensPerPage) || avgTokensPerPage < 0)) {
    throw new RangeError('Invalid token count');
  }
  if (!Number.isFinite(retryMultiplier) || retryMultiplier < 1) throw new RangeError('Invalid retry multiplier');
  if (!Number.isFinite(llmInputUsdPer1m) || llmInputUsdPer1m < 0) {
    throw new RangeError('Invalid downstream LLM input price');
  }
  for (const tokenCount of [medianTokensPerPage, meanTokensPerPage]) {
    if (typeof tokenCount === 'number' && (!Number.isFinite(tokenCount) || tokenCount < 0)) {
      throw new RangeError('Invalid downstream LLM token count');
    }
  }
  if (!(successRate >= 0 && successRate <= 1)) throw new RangeError('Invalid success rate');
  const js = jsPct > 1 ? jsPct / 100 : jsPct;
  const stealth = stealthPct > 1 ? stealthPct / 100 : stealthPct;
  if (!(js >= 0 && stealth >= 0 && js + stealth <= 1)) throw new RangeError('Invalid workload shares');

  const [staticRate, jsRate, stealthRate] = rates(provider, avgTokensPerPage);
  const base = provider.cost_per_1k_pages_usd.advertised_base;
  const billable = monthlyPages * retryMultiplier
    * (provider.charges_on_http_error ? 1 : successRate) / 1000;
  const staticCost = billable * (1 - (js + stealth)) * staticRate;
  const jsCost = billable * js * jsRate;
  const stealthCost = billable * stealth * stealthRate;
  const total = staticCost + jsCost + stealthCost;
  const successes = monthlyPages * successRate;
  const effective = 1000 * total / successes;
  const monthlyCost = roundEven(total, 6);
  const effectivePer1k = successes ? roundEven(effective, 6) : null;
  const llmCost = (tokens?: number | null) => {
    if (llmInputUsdPer1m === 0) {
      return {
        monthly: 0,
        per1k: 0,
        totalMonthly: monthlyCost,
        totalPer1k: effectivePer1k,
      };
    }
    if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens < 0) {
      return { monthly: null, per1k: null, totalMonthly: null, totalPer1k: null };
    }
    const per1k = tokens * retryMultiplier * llmInputUsdPer1m / 1000;
    const monthly = successes / 1000 * per1k;
    return {
      monthly: roundEven(monthly, 6),
      per1k: roundEven(per1k, 6),
      totalMonthly: roundEven(total + monthly, 6),
      totalPer1k: successes ? roundEven(effective + per1k, 6) : null,
    };
  };
  const typical = llmCost(medianTokensPerPage);
  const worst = llmCost(meanTokensPerPage);
  return {
    monthly_pages: monthlyPages,
    js_pct: roundEven(js * 100, 6),
    stealth_pct: roundEven(stealth * 100, 6),
    success_rate_assumption: successRate,
    monthly_cost_usd: monthlyCost,
    effective_cost_per_1k_usd: effectivePer1k,
    advertised_cost_per_1k_usd: base,
    effective_multiplier: successes ? roundEven(effective / base, 6) : null,
    breakdown: {
      static_usd: roundEven(staticCost, 6),
      js_usd: roundEven(jsCost, 6),
      stealth_usd: roundEven(stealthCost, 6),
    },
    retry_multiplier: retryMultiplier,
    llm_input_usd_per_1m: llmInputUsdPer1m,
    llm_typical_monthly_usd: typical.monthly,
    llm_typical_per_1k_usd: typical.per1k,
    llm_worst_monthly_usd: worst.monthly,
    llm_worst_per_1k_usd: worst.per1k,
    total_typical_monthly_usd: typical.totalMonthly,
    total_typical_per_1k_usd: typical.totalPer1k,
    total_worst_monthly_usd: worst.totalMonthly,
    total_worst_per_1k_usd: worst.totalPer1k,
  };
}

export type Cost = ReturnType<typeof calculateProviderWorkloadCost>;
export type CalculatorProvider = Pricing & { slug: string; label: string; successRate: number };

export function calculateCostPerCorrectAnswer(
  extractionCostPer1kUsd: number,
  factPassRate: number | null | undefined,
  llmCostPer1kUsd: number | null = 0,
): number | null {
  if (factPassRate == null || factPassRate === 0 || llmCostPer1kUsd === null) return null;
  if (!Number.isFinite(factPassRate) || factPassRate < 0 || factPassRate > 1) {
    throw new RangeError('Invalid fact pass rate');
  }
  if (!Number.isFinite(extractionCostPer1kUsd) || extractionCostPer1kUsd < 0
    || !Number.isFinite(llmCostPer1kUsd) || llmCostPer1kUsd < 0) {
    throw new RangeError('Invalid cost');
  }
  return roundEven((extractionCostPer1kUsd + llmCostPer1kUsd) / factPassRate, 6);
}

export function rankBills(providers: CalculatorProvider[], pages: number, mix: Mix, tokens: number) {
  return providers.map(p => ({
    provider: p,
    // Pass fractions even at 1%, since the Python API treats 1 as 100%.
    cost: calculateProviderWorkloadCost(p, pages, mix.jsPct / 100, mix.stealthPct / 100, tokens, p.successRate),
  })).sort((a, b) => a.cost.monthly_cost_usd - b.cost.monthly_cost_usd);
}
