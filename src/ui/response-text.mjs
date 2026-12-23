// Lay out long bodies in blocks so the browser can skip the ones off screen.
import { tr } from "../i18n.mjs";

export const LINES_PER_BLOCK = 400;
const LONG_LINE = 20000;

export function textBlocks(text, size = LINES_PER_BLOCK) {
  const blocks = [];
  let start = 0,
    lines = 0;
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) {
    lines++;
    if (lines < size && i - start < LONG_LINE * 2) continue;
    blocks.push({ text: text.slice(start, i + 1), lines });
    start = i + 1;
    lines = 0;
  }
  if (start < text.length || !blocks.length)
    blocks.push({ text: text.slice(start), lines: lines + 1 });
  return blocks;
}

const BINARY_TYPE =
  /^(?:image\/(?!svg)|audio\/|video\/|font\/|application\/(?:pdf|zip|gzip|x-gzip|x-tar|x-7z-compressed|octet-stream|vnd\.(?:ms-|openxmlformats)|wasm|x-protobuf|protobuf))/i;

// The body reached us decoded as text, so only its size and type are usable.
export function binaryType(headers, body) {
  const type = String(
    Object.entries(headers || {}).find(([key]) => key.toLowerCase() === "content-type")?.[1] || "",
  ).split(";")[0].trim();
  if (!body || !/[\u0000\ufffd]/.test(String(body).slice(0, 4096))) return "";
  return BINARY_TYPE.test(type) || !type ? type || tr("알 수 없는 형식") : "";
}
