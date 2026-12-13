function normalizedWords(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s_]+/gu, " ")
    .trim();
}

function subsequenceScore(needle, haystack) {
  let cursor = -1;
  let gaps = 0;
  for (const character of needle) {
    const next = haystack.indexOf(character, cursor + 1);
    if (next < 0) return Number.POSITIVE_INFINITY;
    if (cursor >= 0) gaps += next - cursor - 1;
    cursor = next;
  }
  return 40 + gaps * 2 + Math.max(0, haystack.length - needle.length) * 0.05;
}

function prepare(values) {
  const candidates = [];
  const seen = new Set();
  for (const value of values) {
    if (value == null || seen.has(value)) continue;
    seen.add(value);
    const words = normalizedWords(value);
    if (words) candidates.push({ joined: words.replaceAll(" ", ""), parts: words.includes(" ") ? words.split(" ") : null });
  }
  return candidates;
}

function tokenScore(token, { joined, parts }) {
  const query = token;
  if (joined === query) return 0;
  if (query.length > joined.length || !joined.includes(query[0])) return Number.POSITIVE_INFINITY;
  if (parts?.includes(token)) return 3;
  if (joined.startsWith(query)) return 8 + (joined.length - query.length) * 0.01;
  const containedAt = joined.indexOf(query);
  if (containedAt >= 0) return 16 + containedAt + (joined.length - query.length) * 0.01;
  return subsequenceScore(query, joined);
}

function scoreTokens(tokens, candidates) {
  let total = 0;
  for (const token of tokens) {
    let best = Number.POSITIVE_INFINITY;
    for (const candidate of candidates) {
      best = Math.min(best, tokenScore(token, candidate));
      if (best === 0) break;
    }
    if (!Number.isFinite(best)) return Number.POSITIVE_INFINITY;
    total += best;
  }
  return total;
}

export function fuzzySearchScore(query, values) {
  return scoreTokens(normalizedWords(query).split(" ").filter(Boolean), prepare(values));
}

export function rankFuzzyMatches(items, query, valuesForItem, limit = Number.POSITIVE_INFINITY) {
  return rank(items, normalizedWords(query), index => prepare(valuesForItem(items[index])), limit);
}

function rank(items, normalizedQuery, candidatesAt, limit) {
  if (!normalizedQuery) return items.slice(0, limit);
  const tokens = normalizedQuery.split(" ");
  const matches = [];
  for (let i = 0; i < items.length; i++) {
    const score = scoreTokens(tokens, candidatesAt(i));
    if (Number.isFinite(score)) matches.push({ item: items[i], score });
  }
  matches.sort((a, b) => a.score - b.score);
  return matches.slice(0, limit).map(entry => entry.item);
}

export function createFuzzyIndex(items, valuesForItem, limit) {
  const candidates = items.map(item => prepare(valuesForItem(item)));
  const recent = new Map();
  return query => {
    const key = normalizedWords(query);
    if (!recent.has(key)) {
      if (recent.size >= 32) recent.delete(recent.keys().next().value);
      recent.set(key, rank(items, key, i => candidates[i], limit));
    }
    return recent.get(key).slice();
  };
}
