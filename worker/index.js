const PAGE = "__SOONISH_PAGE__";

function responseHeaders(extra) {
  return Object.assign({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  }, extra || {});
}

function json(value, status, extraHeaders) {
  return new Response(JSON.stringify(value), {
    status: status || 200,
    headers: responseHeaders(Object.assign({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
    }, extraHeaders || {})),
  });
}

function html(value, status, extraHeaders) {
  return new Response(value, {
    status: status || 200,
    headers: responseHeaders(Object.assign({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    }, extraHeaders || {})),
  });
}

function getUser(request) {
  const userId = request.headers.get("oai-authenticated-user-id");
  const email = request.headers.get("oai-authenticated-user-email");
  if (!userId || !email) return null;
  const encodedName = request.headers.get("oai-authenticated-user-full-name");
  const isEncoded = request.headers.get("oai-authenticated-user-full-name-encoding") === "percent-encoded-utf-8";
  let fullName = null;
  if (encodedName) {
    try {
      fullName = isEncoded ? decodeURIComponent(encodedName) : encodedName;
    } catch {
      fullName = null;
    }
  }
  const displayName = String(fullName || email.split("@")[0] || "friend").trim().slice(0, 100) || "friend";
  return { id: userId.slice(0, 200), displayName: displayName };
}

function firstName(value) {
  return String(value || "").trim().split(/\s+/)[0].slice(0, 40) || "friend";
}

function cookieValue(request, wantedName) {
  const cookie = request.headers.get("Cookie") || "";
  const parts = cookie.split(";");
  for (const part of parts) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === wantedName) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

function guestCookie(value, request) {
  const secure = new URL(request.url).protocol === "https:";
  return "soonish_guest=" + encodeURIComponent(value) + "; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax" + (secure ? "; Secure" : "");
}

function sameOrigin(request, url) {
  const origin = request.headers.get("Origin");
  return Boolean(origin && origin === url.origin);
}

async function readBody(request, maxBytes) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > maxBytes) throw new Error("That request is too large.");
  const raw = await request.text();
  if (raw.length > maxBytes) throw new Error("That request is too large.");
  try {
    return JSON.parse(raw || "{}");
  } catch {
    throw new Error("Please send a valid request.");
  }
}

function safeText(value, maximum) {
  return String(value || "").trim().slice(0, maximum);
}

async function storeUser(db, user) {
  const now = new Date().toISOString();
  await db.prepare(
    "INSERT INTO users (id, display_name, created_at, updated_at) VALUES (?1, ?2, ?3, ?3) ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name, updated_at = excluded.updated_at"
  ).bind(user.id, user.displayName, now).run();
}

async function getPlan(db, code, request) {
  const plan = await db.prepare(
    "SELECT code, owner_name, title, details, when_text, created_at FROM plans WHERE code = ?1"
  ).bind(code).first();
  if (!plan) return { notFound: true };
  const user = getUser(request);
  let guestId = null;
  if (!user) guestId = cookieValue(request, "soonish_guest");
  const shouldSetGuest = !user && (!guestId || !/^[A-Za-z0-9-]{24,64}$/.test(guestId));
  if (shouldSetGuest) guestId = crypto.randomUUID().replaceAll("-", "");
  const voterKey = user ? "user:" + user.id : "guest:" + guestId;
  const optionsResult = await db.prepare(
    "SELECT o.id, o.label, o.sort_order, COUNT(v.id) AS votes, GROUP_CONCAT(v.voter_name, ', ') AS voter_names FROM options o LEFT JOIN votes v ON v.option_id = o.id WHERE o.plan_code = ?1 GROUP BY o.id, o.label, o.sort_order ORDER BY o.sort_order ASC"
  ).bind(code).all();
  const selected = await db.prepare(
    "SELECT option_id FROM votes WHERE plan_code = ?1 AND voter_key = ?2"
  ).bind(code, voterKey).first();
  const options = (optionsResult.results || []).map(function (item) {
    return { id: item.id, label: item.label, votes: Number(item.votes || 0), voters: item.voter_names ? item.voter_names.split(", ").slice(0, 8) : [] };
  });
  const totalVotes = options.reduce(function (sum, option) { return sum + option.votes; }, 0);
  const createdDate = new Date(plan.created_at);
  const createdAtLabel = Number.isNaN(createdDate.getTime())
    ? "just now"
    : createdDate.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return {
    plan: {
      code: plan.code,
      ownerName: plan.owner_name,
      title: plan.title,
      details: plan.details,
      whenText: plan.when_text,
      createdAtLabel: createdAtLabel,
      totalVotes: totalVotes,
    },
    options: options,
    myVote: selected ? selected.option_id : null,
    guestCookie: shouldSetGuest ? guestCookie(guestId, request) : null,
  };
}

async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/favicon.ico") {
    return new Response(null, { status: 204, headers: responseHeaders({ "Cache-Control": "public, max-age=86400" }) });
  }

  if (path === "/api/checkout" && request.method === "GET") {
    const target = env.SOONISH_CHECKOUT_URL;
    if (!target || env.SOONISH_PLUS_READY !== "true") {
      return json({ message: "Soonish Plus checkout and paid features are still being set up. No payment was taken." }, 503);
    }
    let parsed;
    try { parsed = new URL(target); } catch { return json({ message: "The checkout link is not configured correctly." }, 503); }
    if (parsed.protocol !== "https:") return json({ message: "The checkout link must use HTTPS." }, 503);
    return json({ url: parsed.toString() });
  }

  if (path === "/api/me" && request.method === "GET") {
    if (!env.DB) return json({ message: "The database is not connected yet." }, 503);
    const user = getUser(request);
    if (!user) return json({ user: null });
    await storeUser(env.DB, user);
    return json({ user: { displayName: user.displayName } });
  }

  if (path === "/api/stats" && request.method === "GET") {
    if (!env.DB) return json({ message: "The database is not connected yet." }, 503);
    const values = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS count FROM users").first(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM plans").first(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM votes").first(),
    ]);
    return json({ members: Number(values[0] && values[0].count || 0), plans: Number(values[1] && values[1].count || 0), votes: Number(values[2] && values[2].count || 0) });
  }

  if (path === "/api/plans" && request.method === "GET") {
    if (!env.DB) return json({ message: "The database is not connected yet." }, 503);
    const user = getUser(request);
    if (!user) return json({ message: "Sign in to view your plans." }, 401);
    await storeUser(env.DB, user);
    const result = await env.DB.prepare(
      "SELECT p.code, p.title, p.when_text, p.created_at, (SELECT COUNT(*) FROM votes v WHERE v.plan_code = p.code) AS vote_count FROM plans p WHERE p.owner_id = ?1 ORDER BY p.created_at DESC LIMIT 50"
    ).bind(user.id).all();
    return json({ plans: (result.results || []).map(function (plan) {
      return { code: plan.code, title: plan.title, whenText: plan.when_text, voteCount: Number(plan.vote_count || 0), createdAt: plan.created_at };
    }) });
  }

  if (path === "/api/plans" && request.method === "POST") {
    if (!env.DB) return json({ message: "The database is not connected yet." }, 503);
    if (!sameOrigin(request, url)) return json({ message: "Please refresh the page and try again." }, 403);
    const user = getUser(request);
    if (!user) return json({ message: "Sign in to create a plan." }, 401);
    let body;
    try { body = await readBody(request, 12000); } catch (error) { return json({ message: error.message }, 400); }
    const title = safeText(body.title, 80);
    const whenText = safeText(body.whenText, 80);
    const details = safeText(body.details, 240);
    const options = Array.isArray(body.options)
      ? body.options.map(function (option) { return safeText(option, 48); }).filter(Boolean)
      : [];
    const uniqueOptions = Array.from(new Set(options.map(function (option) { return option.toLowerCase(); })));
    if (title.length < 3) return json({ message: "Give your plan a title with at least three characters." }, 400);
    if (options.length < 2 || options.length > 6 || uniqueOptions.length !== options.length) {
      return json({ message: "Add two to six different options." }, 400);
    }
    await storeUser(env.DB, user);
    const code = crypto.randomUUID().replaceAll("-", "").slice(0, 12);
    const now = new Date().toISOString();
    await env.DB.prepare(
      "INSERT INTO plans (code, owner_id, owner_name, title, details, when_text, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)"
    ).bind(code, user.id, firstName(user.displayName), title, details, whenText, now).run();
    const inserts = options.map(function (label, index) {
      return env.DB.prepare(
        "INSERT INTO options (id, plan_code, label, sort_order) VALUES (?1, ?2, ?3, ?4)"
      ).bind(crypto.randomUUID(), code, label, index);
    });
    await env.DB.batch(inserts);
    return json({ plan: { code: code, title: title, whenText: whenText } }, 201);
  }

  const planMatch = path.match(/^\/api\/plans\/([A-Za-z0-9_-]{8,32})(?:\/(vote))?$/);
  if (planMatch && request.method === "GET" && !planMatch[2]) {
    if (!env.DB) return json({ message: "The database is not connected yet." }, 503);
    const data = await getPlan(env.DB, planMatch[1], request);
    if (data.notFound) return json({ message: "That plan could not be found." }, 404);
    const headers = data.guestCookie ? { "Set-Cookie": data.guestCookie } : {};
    return json({ plan: data.plan, options: data.options, myVote: data.myVote }, 200, headers);
  }

  if (planMatch && planMatch[2] === "vote" && request.method === "POST") {
    if (!env.DB) return json({ message: "The database is not connected yet." }, 503);
    if (!sameOrigin(request, url)) return json({ message: "Please refresh the page and try again." }, 403);
    let body;
    try { body = await readBody(request, 3000); } catch (error) { return json({ message: error.message }, 400); }
    const code = planMatch[1];
    const plan = await env.DB.prepare("SELECT code FROM plans WHERE code = ?1").bind(code).first();
    if (!plan) return json({ message: "That plan could not be found." }, 404);
    const optionId = safeText(body.optionId, 80);
    const option = await env.DB.prepare("SELECT id FROM options WHERE id = ?1 AND plan_code = ?2").bind(optionId, code).first();
    if (!option) return json({ message: "Choose one of the options on this plan." }, 400);
    const user = getUser(request);
    let guestId = null;
    let setCookie = null;
    if (!user) {
      guestId = cookieValue(request, "soonish_guest");
      if (!guestId || !/^[A-Za-z0-9-]{24,64}$/.test(guestId)) guestId = crypto.randomUUID().replaceAll("-", "");
      setCookie = guestCookie(guestId, request);
    } else {
      await storeUser(env.DB, user);
    }
    const name = user ? firstName(user.displayName) : firstName(safeText(body.name, 40));
    if (!name || name === "friend") {
      if (!user && !safeText(body.name, 40)) return json({ message: "Add your name so the group knows who voted." }, 400);
    }
    const voterKey = user ? "user:" + user.id : "guest:" + guestId;
    await env.DB.prepare(
      "INSERT INTO votes (id, plan_code, option_id, voter_key, voter_name, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(plan_code, voter_key) DO UPDATE SET option_id = excluded.option_id, voter_name = excluded.voter_name, created_at = excluded.created_at"
    ).bind(crypto.randomUUID(), code, optionId, voterKey, name, new Date().toISOString()).run();
    return json({ saved: true }, 200, setCookie ? { "Set-Cookie": setCookie } : {});
  }

  if (path === "/api/me" || path === "/api/stats" || path === "/api/plans" || planMatch) {
    return json({ message: "That method is not available." }, 405, { Allow: "GET, POST" });
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return json({ message: "That method is not available." }, 405, { Allow: "GET, HEAD" });
  }

  return html(PAGE);
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await handle(request, env);
    } catch {
      return json({ message: "Something went wrong. Please try again." }, 500);
    }
  },
};

