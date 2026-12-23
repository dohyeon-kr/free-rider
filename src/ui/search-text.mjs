// Finds things the way people type them: any case, any spacing, Korean by first
// consonants ("ㄹㄱㅇ") and Korean that is still being typed ("로그이" on the way to "로그인").
const LEADS = [..."ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"];
const VOWELS = "ㅏ ㅐ ㅑ ㅒ ㅓ ㅔ ㅕ ㅖ ㅗ ㅗㅏ ㅗㅐ ㅗㅣ ㅛ ㅜ ㅜㅓ ㅜㅔ ㅜㅣ ㅠ ㅡ ㅡㅣ ㅣ".split(" ");
const TAILS = ["", ..."ㄱ ㄲ ㄱㅅ ㄴ ㄴㅈ ㄴㅎ ㄷ ㄹ ㄹㄱ ㄹㅁ ㄹㅂ ㄹㅅ ㄹㅌ ㄹㅍ ㄹㅎ ㅁ ㅂ ㅂㅅ ㅅ ㅆ ㅇ ㅈ ㅊ ㅋ ㅌ ㅍ ㅎ".split(" ")];
const SINGLE = { ㄳ: "ㄱㅅ", ㄵ: "ㄴㅈ", ㄶ: "ㄴㅎ", ㄺ: "ㄹㄱ", ㄻ: "ㄹㅁ", ㄼ: "ㄹㅂ", ㄽ: "ㄹㅅ", ㄾ: "ㄹㅌ", ㄿ: "ㄹㅍ", ㅀ: "ㄹㅎ", ㅄ: "ㅂㅅ" };

const syllable = (char) => {
  const at = char.charCodeAt(0) - 0xac00;
  return at >= 0 && at < 11172 ? [Math.floor(at / 588), Math.floor((at % 588) / 28), at % 28] : null;
};
const lead = (char) => {
  const parts = syllable(char);
  return parts ? LEADS[parts[0]] : char;
};
const letters = (text) => [...text].map((char) => {
  const parts = syllable(char);
  return parts ? LEADS[parts[0]] + VOWELS[parts[1]] + TAILS[parts[2]] : SINGLE[char] || char;
}).join("");

// NFC: file names and some editors hand over Korean split into its letters.
const plain = (text) => String(text ?? "").normalize("NFC").toLowerCase();
const tight = (text) => text.replace(/[\s_-]+/g, "");

export function searchable(text) {
  const words = plain(text), joined = tight(words);
  return { words, joined, leads: [...joined].map(lead).join(""), letters: letters(joined) };
}

// How well one part of the query fits: 0 is "not at all", more is better.
function fit(part, target) {
  const { joined, words, leads } = target;
  if (joined === part) return 100;
  if (joined.startsWith(part)) return 80;
  // The start of a later word: "orders" in "List orders", "me" in "/users/me".
  for (let at = words.indexOf(part); at >= 0; at = words.indexOf(part, at + 1))
    if (/[\s/_.:{}-]/.test(words[at - 1] || " ")) return 65;
  if (joined.includes(part)) return 50;
  if (/^[ㄱ-ㅎ]+$/.test(part)) {
    const consonants = [...part].map((char) => SINGLE[char] || char).join("");
    return leads.startsWith(consonants) ? 60 : leads.includes(consonants) ? 40 : 0;
  }
  if (/[ㄱ-ㅣ가-힣]/.test(part)) {
    const typed = letters(part);
    return target.letters.startsWith(typed) ? 70 : target.letters.includes(typed) ? 45 : mixed(part, joined) ? 35 : 0;
  }
  return 0;
}
// "로ㄱㅇ": whole syllables and first consonants together.
function mixed(part, joined) {
  const wanted = [...part], given = [...joined];
  return given.some((_, from) => from + wanted.length <= given.length &&
    wanted.every((char, at) => char === given[from + at] || char === lead(given[from + at])));
}

// `fields` go from most to least telling: name, then address, then place.
// Every word of the query has to be somewhere; spaces may also be missing or extra.
export function score(query, fields) {
  const words = plain(query).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  const best = (part) => Math.max(...fields.map((field, at) => fit(tight(part) || part, field) * (at ? 0.6 ** at : 1)));
  const each = words.map(best);
  const whole = words.length > 1 ? best(words.join("")) : 0;
  return Math.max(whole, each.every(Boolean) ? each.reduce((sum, value) => sum + value) / each.length : 0);
}
