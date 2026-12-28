const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const formLength = 45;

function validToken(token) {
  return token.length === 43 && tokenPattern.test(token);
}

function page(heading, message, status = 200, token = "") {
  const form = token ? `<form method="post" action="/unsubscribe">
      <input type="hidden" name="t" value="${token}">
      <button type="submit">수신거부 / Unsubscribe</button>
    </form>` : "";
  return new Response(`<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>CERANIX PDC 메일 수신거부</title>
<link rel="stylesheet" href="/assets/subscription.css">
</head>
<body>
<main>
  <img src="/LOGO.png" alt="CERANIX" width="157">
  <h1>${heading}</h1>
  <p>${message}</p>
  ${form}
</main>
</body>
</html>`, {
    status,
    headers: {
      "Content-Type": "text/html; charset=UTF-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

function invalidLink() {
  return page("수신거부 링크를 확인해 주세요.", "받은 메일에서 수신거부 링크를 다시 열어 주세요. <span lang='en'>Please reopen the unsubscribe link in your email.</span>", 400);
}

async function readToken(request) {
  const contentType = request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/x-www-form-urlencoded" || !request.body) return "";
  const reader = request.body.getReader();
  const buffer = new Uint8Array(formLength);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > buffer.byteLength) {
        await reader.cancel();
        return "";
      }
      buffer.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const body = new TextDecoder().decode(buffer.subarray(0, length));
  return body.startsWith("t=") ? body.slice(2) : "";
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  if (request.method === "GET") {
    const token = url.searchParams.get("t") ?? "";
    if (!validToken(token)) return invalidLink();
    return page("CERANIX PDC 광고 메일 수신거부",
      "아래 버튼을 누르면 이 주소로 보내는 PDC 광고 메일을 중단합니다. <span lang='en'>Confirm to stop receiving PDC marketing emails.</span>",
      200, token);
  }
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "GET, POST", "Cache-Control": "no-store" } });
  }
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) return invalidLink();
  try {
    const token = await readToken(request);
    if (!validToken(token)) return invalidLink();
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const result = await env.PDC_UNSUBSCRIBE_DB.prepare(`
      UPDATE pdc_unsubscribe
      SET opted_out_at = COALESCE(opted_out_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      WHERE token_hash = ?
      RETURNING opted_out_at
    `).bind(hash).first();
    if (!result) {
      return page("유효한 수신거부 링크를 찾을 수 없습니다.", "받은 메일의 링크를 다시 확인해 주세요. <span lang='en'>This unsubscribe link could not be found. Please check the link in your email.</span>", 404);
    }
    return page("수신거부가 완료됐습니다.", "이 주소로 보내는 PDC 광고 메일을 중단했습니다. <span lang='en'>You will no longer receive CERANIX PDC marketing emails.</span>");
  } catch {
    return page("잠시 후 다시 시도해 주세요.", "지금은 수신거부를 처리할 수 없습니다. <span lang='en'>Unsubscribe is temporarily unavailable. Please try again.</span>", 503);
  }
}
