/**
 * The words, in English and Korean, by which a screen or a question asks for what only a person gives.
 * The lists are marked pure, so that the web app, which asks none of this, does not load them.
 */

const SECRET =
  "(?:password|passphrase|passcode|PIN|OTP|(?:API|access|auth|authentication) (?:key|token)|(?:login|one-time|verification) code)";
// \b knows no Hangul, so what must not follow is named: 암호화 is encryption, 암호문 its result.
const SECRET_KO =
  "(?:비밀 ?번호|암호(?![화문])|패스워드|인증 ?(?:번호|코드|토큰)|보안 ?코드|일회용 ?(?:번호|코드)|(?:API|액세스|접근) ?(?:키|토큰))";
/** The last line of a program that takes a secret: `[sudo] password for someone:`, `새 암호:`, `Token:`, or the bare word. */
const SECRET_ENTRY = /* @__PURE__ */ (() => [
  new RegExp(String.raw`(?:\b(?:${SECRET}|token)\b|${SECRET_KO})[^?？]*[:：]\s*[*•]*$`, "i"),
  new RegExp(
    String.raw`^[^\p{L}\p{N}]*(?:(?:please|enter|type|paste|your|the|new|current|old|confirm|repeat|retype|again) )*(?:${SECRET}|token)$`,
    "iu",
  ),
  new RegExp(
    String.raw`^[^\p{L}\p{N}]*(?:\S+ ){0,3}${SECRET_KO}(?:[을를]? ?(?:다시 )?입력\S*(?: \S{1,4})?)?\.*$`,
    "iu",
  ),
])();
const ACCOUNT = [
  /\b(?:which|what|select|choose|pick|switch|use)\b.{0,60}\b(?:account|organi[sz]ation)s?\b/i,
  /(?:어느|어떤|무슨|다른) (?:\S+ )?(?:계정|조직)/,
  /(?:계정|조직)(?:[을를]|으?로)? ?(?:선택|고르|골라|고를|전환|바꾸|바꿀|변경|로그인|사용(?:할|하시)|쓸까|쓰시|할까|하시|할래)/,
];
const OTHERS = /* @__PURE__ */ (() => [
  /^(?:log|sign) ?in\b|\b(?:want|like|need) to (?:log|sign) ?in\b/i,
  /^로그인$|로그인 ?(?:할|하시|하겠|하세|합니|해 ?[주줘]|해야|이 필요)/,
  new RegExp(String.raw`\b(?:enter|paste|type|provide|share|give|use)\b.{0,40}\b${SECRET}\b`, "i"),
  new RegExp(String.raw`${SECRET_KO}.{0,12}(?:입력 ?[하해할]|붙여|알려|적어|보내|넣어|주세요|무엇|뭐|뭔)`, "i"),
  /\b(?:buy|purchase|pay|subscribe)\b.{0,60}(?:[$€£₩]|\b(?:plan|credits?|subscription|licen[cs]e|seats?|now)\b)/i,
  /\bupgrade\b.{0,40}(?:[$€£₩]|\b(?:plan|subscription|tier|Pro|Max|Plus)\b)/i,
  /\b(?:confirm|complete|make|add)\b.{0,20}\b(?:purchase|payment|checkout)\b/i,
  /[$€£₩]\s?\d[\d,.]*\s*(?:\/|per|a)\s*(?:mo|month|year|yr|seat|user)\b/i,
  /^(?:결제|구매|구독)$|(?:결제|구매|구입|구독|충전)[를을]? ?(?:할|하시|하겠|하세|하기|합니|해 ?[주줘]|진행|승인|확정)/,
  /유료 ?(?:플랜|요금제|버전|구독)|요금제.{0,20}(?:업그레이드|변경|바꾸|바꿀|올리|올릴)|업그레이드.{0,20}(?:요금제|플랜|유료)/,
  /\d[\d,]* ?[만천]? ?원(?=$|[\s.,?!/]|[을이에씩]|으로|입니다)/,
])();

/** One spelling of a text: a syllable may come as its letters, and a space may be any. */
const spelled = (text: string): string => text.normalize("NFC").replaceAll(/\s+/g, " ").trim();

/** Whether this last line of a screen waits for a secret. */
export const asksSecret = (line: string): boolean => SECRET_ENTRY.some((words) => words.test(spelled(line)));

/** Whether this text asks which account to use. */
export const asksAccount = (text: string): boolean => ACCOUNT.some((words) => words.test(spelled(text)));

/** Whether a question, or one of its answers, is about an account, a sign-in, a secret or buying something. */
export const isPersonsMatter = (text: string): boolean =>
  asksAccount(text) || OTHERS.some((words) => words.test(spelled(text)));
