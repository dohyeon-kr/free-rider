import { button, el, field, input, secretInput, select } from "./dom.js";
import { DEFAULT_CALLBACK, switchAuth } from "../modules/auth/config.mjs";
import { locale, tr } from "../i18n.mjs";

const api = window.client;
let shown = null; // The token row on the screen now.
api.onOAuthChanged?.(() => shown?.());

// What was typed for each type, until the app closes. Trying another type and
// coming back does not lose it, and it is never saved with the wrong type.
const typed = new WeakMap();
export function changeAuthType(target, value, type) {
  const kept = typed.get(target) || {};
  kept[value.type] = value;
  typed.set(target, kept);
  return { ...(kept[type] || switchAuth(value, type)), type };
}

// change(key, value) keeps one setting.
export function oauthFields(value, change) {
  const login = value.grantType !== "client_credentials";
  const text = (label, key, placeholder = "") => field(label, input(value[key], (next) => change(key, next), { placeholder, spellcheck: false, autocomplete: "off", "data-oauth": key }));
  return el("div", { class: "oauth-fields" },
    field("Grant Type", select(value.grantType || "authorization_code", [["authorization_code", "Authorization Code (PKCE)"], ["client_credentials", "Client Credentials"]],
      (next) => change("grantType", next, true), { "data-oauth": "grantType" })),
    field(tr("Client Secret 보내는 방법"), select(value.clientAuth || "header", [["header", tr("Basic Auth 헤더")], ["body", tr("본문")]], (next) => change("clientAuth", next), { "data-oauth": "clientAuth" })),
    login ? text("Auth URL", "authUrl", "https://example.com/authorize") : null,
    text("Access Token URL", "tokenUrl", "https://example.com/token"),
    text("Client ID", "clientId"),
    field("Client Secret", secretInput(value.password, (next) => change("password", next), { placeholder: "{{CLIENT_SECRET}}", autocomplete: "off", spellcheck: false, "data-oauth": "password" })),
    text("Scope", "scope", "read write"),
    text("Audience", "audience", tr("필요할 때만")),
    login ? el("div", { class: "oauth-callback" }, text("Callback URL", "callbackUrl", DEFAULT_CALLBACK),
      el("p", { class: "hint", text: tr("로그인 서버에 등록한 주소와 같아야 해요. 포트를 적지 않으면 로그인할 때마다 빈 포트를 써요.") })) : null,
  );
}

const time = (at) => new Date(at).toLocaleString(locale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
const isPlain = (address) => /^http:\/\/(?!localhost[:/]|127\.|\[::1\])/i.test(String(address || "").trim());

// The token of `place()` ({ request, environment, collection }) and its buttons.
// Hidden while no OAuth settings count there.
export function oauthToken(place, value = null) {
  const root = el("div", { class: "oauth-token", hidden: true, role: "group", "aria-label": tr("OAuth 2.0 토큰") });
  let round = 0, failed = "", busy = false, pressed = "";
  const focusedAction = () => root.contains(document.activeElement) ? document.activeElement.dataset.oauthAction : "";
  const act = (name) => async () => {
    failed = "";
    busy = name !== "oauth-obtain";
    const wait = api[name](place()).catch((error) => { failed = error.message; }).finally(() => { busy = false; });
    if (busy) pressed = focusedAction(); // A button that is turned off loses the focus.
    if (busy) for (const item of root.querySelectorAll("button")) item.disabled = true;
    await wait;
    await draw();
  };
  const get = (label) => button(label, act("oauth-obtain"), { "data-oauth-action": "obtain" });
  const renew = () => button(tr("새로 받기"), act("oauth-refresh"), { "data-oauth-action": "refresh" });
  const clear = () => button(tr("지우기"), act("oauth-clear"), { title: tr("이 컴퓨터에서만 지워요."), "data-oauth-action": "clear" });

  function parts(status) {
    const login = status.grantType !== "client_credentials";
    if (status.waitingUntil) return { title: tr("브라우저에서 로그인을 기다리고 있어요"),
      text: status.waitingOther ? tr("그사이 설정이 바뀌었어요. 취소하고 다시 로그인해요.") : tr`${time(status.waitingUntil)}까지 기다려요.`,
      buttons: [button(tr("취소"), () => api["oauth-cancel"](), { "data-oauth-action": "cancel" })] };
    if (status.state === "unset") return { title: tr("토큰을 받을 수 없어요"), text: status.problem, buttons: [] };
    const renews = login ? tr("만료되면 요청을 보내기 전에 새로 받아요.") : tr("요청을 보낼 때 자동으로 받아요.");
    if (status.state === "none") return { title: tr("토큰이 없어요"), text: login ? tr("기본 브라우저에서 로그인하고 돌아와요.") : renews, buttons: [get(tr("토큰 받기"))] };
    const can = !login || status.canRefresh, ended = status.state === "expired";
    return {
      title: ended ? tr("토큰이 만료됐어요") : tr("토큰을 받았어요"),
      text: [!status.expiresAt ? tr("만료 시각은 서버가 알려 주지 않았어요.") : ended ? tr`${time(status.expiresAt)}에 끝났어요.` : tr`${time(status.expiresAt)}까지 쓸 수 있어요.`,
        !status.expiresAt ? "" : can ? renews : tr("만료되면 다시 로그인해야 해요."),
        status.kept === false ? tr("파일에 저장하지 못해서 앱을 닫으면 사라져요.") : ""].filter(Boolean).join(" "),
      buttons: [can ? renew() : null, login ? get(tr("다시 로그인")) : null, clear()],
    };
  }
  async function draw() {
    const mine = round += 1;
    let status = null;
    try { status = await api["oauth-status"](place()); } catch (error) { status = { state: "unset", problem: error.message }; }
    if (mine !== round || busy) return;
    root.hidden = !status;
    if (!status) return root.replaceChildren();
    const { title, text, buttons } = parts(status), problem = status.state !== "unset" && !status.waitingUntil && (status.problem || failed);
    const focused = focusedAction() || (document.activeElement === document.body ? pressed : "");
    pressed = "";
    root.replaceChildren(
      el("div", { class: "oauth-state", role: "status" },
        el("strong", { text: title }), el("p", { class: "hint", text }),
        problem ? el("p", { class: "error", text: problem }) : null,
        value && [value.authUrl, value.tokenUrl].some(isPlain) ? el("p", { class: "hint oauth-plain", text: tr("http 주소에는 비밀번호와 토큰이 암호화되지 않은 채로 가요.") }) : null),
      ...buttons.filter(Boolean),
    );
    if (focused) (root.querySelector(`[data-oauth-action="${focused}"]`) || root.querySelector("button"))?.focus();
  }
  shown = () => { if (root.isConnected) draw(); };
  draw();
  return { element: root, draw };
}
