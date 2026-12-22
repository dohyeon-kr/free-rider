// JSON.parse turns 12345678901234567890 into 12345678901234567000 and 1.0 into
// 1. An API client must show and reuse the number the server actually sent.

// Same layout as JSON.stringify(value, null, 2), but copies every token as is.
export function formatJson(text) {
  const source = String(text);
  JSON.parse(source); // Reject invalid input; the scanner below assumes valid JSON.
  const out = [];
  const line = (depth) => "\n" + "  ".repeat(depth);
  let depth = 0;
  for (const token of tokens(source)) {
    if (token === "{" || token === "[") out.push(token, line(++depth));
    else if (token === "}" || token === "]") {
      depth--;
      // An empty object or array stays on one line.
      if (/^[[{]$/.test(out.at(-2)) && out.at(-1) === line(depth + 1)) out.pop();
      else out.push(line(depth));
      out.push(token);
    } else if (token === ",") out.push(token, line(depth));
    else out.push(token === ":" ? ": " : token);
  }
  return out.join("");
}

// Strings are found by hand: one regular expression overflows on very long ones.
function* tokens(source) {
  const next = /[[\]{},:"]|[^\s"[\]{},:]+/g;
  for (let found; (found = next.exec(source)); ) {
    if (found[0] !== '"') {
      yield found[0];
      continue;
    }
    let end = source.indexOf('"', next.lastIndex);
    while (escaped(source, end)) end = source.indexOf('"', end + 1);
    yield source.slice(found.index, end + 1);
    next.lastIndex = end + 1;
  }
}
function escaped(source, at) {
  let start = at;
  while (source[start - 1] === "\\") start--;
  return (at - start) % 2 === 1;
}

// Integers beyond Number's exact range become BigInt; everything else is unchanged.
export function parseJsonExact(text) {
  return JSON.parse(text, (_key, value, context) =>
    typeof value === "number" && !Number.isSafeInteger(value) && /^-?\d+$/.test(context?.source || "")
      ? BigInt(context.source)
      : value,
  );
}
