// 模型单价表(USD / 1M tokens)
// 来源:OpenAI / Anthropic 公开定价。仅为预估,实际以账单为准。
// 可在设置中覆盖(customPricing)。
const PRICING_TABLE = {
  // OpenAI
  'gpt-5.5':         { input: 1.25,  cachedInput: 0.125, output: 10 },
  'gpt-5':           { input: 1.25,  cachedInput: 0.125, output: 10 },
  'gpt-4o':          { input: 2.5,   cachedInput: 1.25,  output: 10 },
  'gpt-4o-mini':     { input: 0.15,  cachedInput: 0.075, output: 0.6 },
  'gpt-4-turbo':     { input: 10,    cachedInput: 5,     output: 30 },
  'o1':              { input: 15,    cachedInput: 7.5,   output: 60 },
  'o1-mini':         { input: 3,     cachedInput: 1.5,   output: 12 },
  'o3':              { input: 15,    cachedInput: 7.5,   output: 60 },
  'o3-mini':         { input: 3,     cachedInput: 1.5,   output: 12 },
  'o4-mini':         { input: 3,     cachedInput: 1.5,   output: 12 },
  // Anthropic
  'claude-sonnet-4':     { input: 3,  cachedInput: 0.3,  output: 15 },
  'claude-opus-4':       { input: 15, cachedInput: 1.5,  output: 75 },
  'claude-haiku-3.5':    { input: 0.8,cachedInput: 0.08, output: 4 },
  // Doubao(字节)
  'doubao-pro':      { input: 0.8,   cachedInput: 0.08,  output: 2 },
  'doubao-lite':     { input: 0.3,   cachedInput: 0.03,  output: 0.6 },
  // DeepSeek
  'deepseek-chat':   { input: 0.27,  cachedInput: 0.027, output: 1.1 },
  'deepseek-reasoner': { input: 0.55, cachedInput: 0.055, output: 2.19 },
  // 默认(未知模型)
  '_default':        { input: 1.25,  cachedInput: 0.125, output: 5 }
};

const DEFAULT_USD_TO_CNY = 7.2;

function getPrice(model, customPricing = {}) {
  if (!model) return customPricing._default || PRICING_TABLE._default;
  const lower = String(model).toLowerCase();
  if (customPricing[lower]) return customPricing[lower];
  if (PRICING_TABLE[lower]) return PRICING_TABLE[lower];
  // 模糊匹配前缀(如 gpt-5.5-2026-07-01)
  for (const key of Object.keys(PRICING_TABLE)) {
    if (key !== '_default' && lower.startsWith(key)) {
      return customPricing[key] || PRICING_TABLE[key];
    }
  }
  return customPricing._default || PRICING_TABLE._default;
}

// 计算单条记录费用
// OpenAI usage 语义:input_tokens 已包含 cached_tokens
// 计费:非缓存输入按 input 价 + 缓存输入按 cachedInput 价 + 输出按 output 价
function calculateCost(record, usdToCny = DEFAULT_USD_TO_CNY, currency = 'USD', customPricing = {}) {
  const price = getPrice(record.model, customPricing);
  const nonCachedInput = Math.max(0, (record.inputTokens || 0) - (record.cachedTokens || 0));
  const usd =
    (nonCachedInput / 1_000_000) * price.input +
    ((record.cachedTokens || 0) / 1_000_000) * price.cachedInput +
    ((record.outputTokens || 0) / 1_000_000) * price.output;
  return currency === 'CNY' ? usd * usdToCny : usd;
}

function formatCurrency(amount, currency) {
  const unit = currency === 'CNY' ? '元' : '美元';
  if (amount < 0.01 && amount > 0) return `${amount.toFixed(4)} ${unit}`;
  return `${amount.toFixed(2)} ${unit}`;
}

module.exports = {
  PRICING_TABLE, DEFAULT_USD_TO_CNY,
  getPrice, calculateCost, formatCurrency
};
