// What Claude's tokens cost, in dollars per million: https://platform.claude.com/docs/en/about-claude/pricing, read on 2026-12-30.
// [input, writing to the cache for 5 minutes, reading from the cache, output]. The first name that a model's name begins with counts.
const PRICES = [
  ['claude-fable-5-2', 8, 10, 0.2, 40],
  ['claude-fable-5-1', 10, 12.5, 0.25, 50],
  ['claude-fable-5', 10, 12.5, 1, 50],
  ['claude-opus-5-6', 4, 5, 0.2, 20],
  ['claude-opus-5-5', 4, 5, 0.2, 20],
  ['claude-opus-5', 5, 6.25, 0.5, 25],
  ['claude-opus-4', 5, 6.25, 0.5, 25],
  ['claude-sonnet-5-6', 2, 2.5, 0.1, 10],
  ['claude-sonnet-5-5', 2, 2.5, 0.1, 10],
  ['claude-sonnet-5', 2, 2.5, 0.2, 10],
  ['claude-sonnet-4', 3, 3.75, 0.3, 15],
  ['claude-haiku-5-5:long', 0.5, 0.625, 0.05, 2.5],  // more than 100,000 tokens in one question
  ['claude-haiku-5-5', 0.1, 0.125, 0.01, 0.5],
  ['claude-haiku-4-5', 1, 1.25, 0.1, 5],
];

/** {dollars, calls, chats, rows: [{model, dollars or null, calls, tokens}], unknown: whether a model has no price here}, or null without any use. */
export function cost(usage) {
  const found = new Map();
  for (const [key, one] of Object.entries(usage?.models || {})) {
    const price = PRICES.find(([name]) => key.startsWith(name)), model = key.replace(/:long$/, '');
    const dollars = price ? (one.input * price[1] + one.write * price[2] + one.read * price[3] + one.output * price[4]) / 1e6 : null;
    const row = found.get(model) || { model, dollars: 0, calls: 0, tokens: 0 };
    row.dollars = dollars === null || row.dollars === null ? null : row.dollars + dollars;
    row.calls += one.calls;
    row.tokens += one.input + one.write + one.read + one.output;
    found.set(model, row);
  }
  const rows = [...found.values()].sort((a, b) => b.dollars - a.dollars);
  if (!rows.length) return null;
  return { rows, chats: usage.chats, calls: rows.reduce((s, r) => s + r.calls, 0), dollars: rows.reduce((s, r) => s + (r.dollars || 0), 0), unknown: rows.some((r) => r.dollars === null) };
}

export const money = (dollars) => (dollars > 0 && dollars < 0.01 ? 'under $0.01' : dollars.toLocaleString('en-US', { style: 'currency', currency: 'USD' }));

/** What the dollars mean for these chats: on a plan nobody pays them. */
export const worthNote = (runs) => (runs.length && runs.every((r) => r.plan)
  ? 'Claude usage is not a bill. These chats ran on your Claude plan, and this is what the same work would cost at API prices.'
  : 'Claude usage is what the work costs at API prices. Chats that run on a Claude plan are covered by the plan.');
