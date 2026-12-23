// What a saved request needs before it is sent, whoever sends it.
const rowList = (value) => Array.isArray(value) ? value
  : Object.entries(value || {}).map(([key, item]) => ({ key, value: String(item ?? ""), enabled: true }));

export function readyToSend(request) {
  const ready = structuredClone(request);
  if (ready.bodyType === "none") ready.body = "";
  const headers = rowList(ready.headers);
  if (ready.bodyType === "json" && ready.body && !headers.some((h) => String(h.key).toLowerCase() === "content-type"))
    ready.headers = [...headers, { key: "Content-Type", value: "application/json", enabled: true }];
  return ready;
}
