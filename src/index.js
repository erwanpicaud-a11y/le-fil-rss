const DEFAULT_SOURCES = [
  { id: "le-parisien", name: "Le Parisien", category: "Actualités", url: "https://feeds.leparisien.fr/leparisien/rss", enabled: true },
  { id: "franceinfo", name: "Franceinfo", category: "Actualités", url: "https://www.francetvinfo.fr/titres.rss", enabled: true },
  { id: "20-minutes", name: "20 Minutes", category: "Locale", url: "https://www.20minutes.fr/feeds/rss-une.xml", enabled: true },
  { id: "numerama", name: "Numerama", category: "Technologie", url: "https://www.numerama.com/feed/", enabled: true },
  { id: "france-inter", name: "France Inter", category: "Culture", url: "https://www.radiofrance.fr/franceinter/rss", enabled: true },
  { id: "guardian-world", name: "The Guardian World", category: "Médias britanniques", url: "https://www.theguardian.com/world/rss", enabled: true },
  { id: "guardian-business", name: "The Guardian Business", category: "Médias britanniques", url: "https://www.theguardian.com/uk/business/rss", enabled: true },
  { id: "financial-times", name: "Financial Times", category: "Économie", url: "https://www.ft.com/rss/home", enabled: true },
  { id: "les-echos", name: "Les Échos", category: "Économie", url: "https://syndication.lesechos.fr/rss/rss_une.xml", enabled: true }
];

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2[0-9]|3[0-1])\./,
  /^169\.254\./,
  /^0\./,
  /^\[?::1\]?$/,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd[0-9a-f]{2}:/i
];

function isSafeExternalUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (_) {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase();
  if (!host || PRIVATE_HOST_PATTERNS.some((rx) => rx.test(host))) return false;
  return true;
}

function decodeEntities(str) {
  if (!str) return "";
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function plainText(htmlOrXml) {
  return decodeEntities(htmlOrXml || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeUrl(raw, baseUrl) {
  if (!raw) return "";
  const cleaned = decodeEntities(String(raw)).trim();
  if (!cleaned || /^(?:javascript|data|vbscript):/i.test(cleaned)) return "";
  try {
    const resolved = cleaned.startsWith("//")
      ? new URL("https:" + cleaned)
      : new URL(cleaned, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return "";
    return resolved.href;
  } catch (_) {
    return "";
  }
}

function isUnwantedImage(url) {
  return /1x1|pixel|tracker|beacon|spacer|doubleclick|googlesyndication|adsystem|badge|favicon/i.test(url);
}

function extractImageFromBlock(blockXml, baseUrl) {
  const candidates = [];
  const attrPatterns = [
    /<media:content[^>]+url=["']([^"']+)["'][^>]*>/gi,
    /<media:thumbnail[^>]+url=["']([^"']+)["'][^>]*>/gi,
    /<enclosure[^>]+url=["']([^"']+)["'][^>]*>/gi
  ];

  for (const rx of attrPatterns) {
    let m;
    while ((m = rx.exec(blockXml)) !== null) {
      const normalized = normalizeUrl(m[1], baseUrl);
      if (normalized && !isUnwantedImage(normalized)) {
        candidates.push(normalized);
      }
    }
  }

  const imgRx = /<img[^>]+(?:src|data-src|srcset)=["']([^"']+)["'][^>]*>/gi;
  let imgMatch;
  while ((imgMatch = imgRx.exec(blockXml)) !== null) {
    const rawVal = imgMatch[1];
    const firstPart = rawVal.includes(",") ? rawVal.split(",")[0].trim().split(/\s+/)[0] : rawVal;
    const normalized = normalizeUrl(firstPart, baseUrl);
    if (normalized && !isUnwantedImage(normalized)) {
      candidates.push(normalized);
    }
  }

  return candidates[0] || "";
}

function extractTagValue(blockXml, tagNames) {
  for (const tag of tagNames) {
    const escaped = tag.replace(/:/g, "\\:");
    const rx = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "i");
    const m = rx.exec(blockXml);
    if (m && m[1]) return m[1];
  }
  return "";
}

function extractAtomLink(blockXml, baseUrl) {
  const linkTags = blockXml.match(/<link[^>]*>/gi) || [];
  for (const tag of linkTags) {
    const relM = /rel=["']([^"']*)["']/i.exec(tag);
    const rel = relM ? relM[1].toLowerCase() : "alternate";
    if (rel === "alternate" || rel === "") {
      const hrefM = /href=["']([^"']+)["']/i.exec(tag);
      if (hrefM && hrefM[1]) {
        const u = normalizeUrl(hrefM[1], baseUrl);
        if (u) return u;
      }
    }
  }
  const textLink = extractTagValue(blockXml, ["link"]);
  const normalizedLink = normalizeUrl(textLink, baseUrl);
  if (normalizedLink) return normalizedLink;

  const guidM = /<guid[^>]*isPermaLink=["']true["'][^>]*>([\s\S]*?)<\/guid>/i.exec(blockXml);
  if (guidM && guidM[1]) {
    return normalizeUrl(guidM[1], baseUrl);
  }
  return "";
}

function isLikelyHtmlDocument(text) {
  const sample = String(text || "").trim().slice(0, 600).toLowerCase();
  return (
    sample.startsWith("<!doctype html") ||
    sample.startsWith("<html") ||
    (sample.includes("<html") && sample.includes("<body") && !sample.includes("<rss") && !sample.includes("<feed"))
  );
}

function parseFeedXml(xmlText, sourceMeta) {
  if (isLikelyHtmlDocument(xmlText)) {
    throw new Error("Page HTML reçue au lieu d'un flux RSS/Atom.");
  }

  const items = [];
  const itemMatches = xmlText.match(/<(?:item|entry)(?:\s[^>]*)?>[\s\S]*?<\/(?:item|entry)>/gi) || [];

  for (const block of itemMatches) {
    const rawTitle = extractTagValue(block, ["title"]);
    const title = plainText(rawTitle);
    if (!title) continue;

    let link = normalizeUrl(extractTagValue(block, ["link"]), sourceMeta.url);
    if (!link) {
      link = extractAtomLink(block, sourceMeta.url);
    }
    if (!link || !isSafeExternalUrl(link)) continue;

    const rawDesc = extractTagValue(block, ["content:encoded", "description", "summary", "content"]);
    const summary = plainText(rawDesc).slice(0, 280);
    const rawDate = extractTagValue(block, ["pubDate", "published", "updated", "dc:date"]);
    const dateText = plainText(rawDate);
    const parsedTs = dateText ? Date.parse(dateText) : NaN;
    const timestamp = Number.isFinite(parsedTs) ? parsedTs : Date.now();
    const image = extractImageFromBlock(block, link || sourceMeta.url);

    items.push({
      id: `${sourceMeta.id || sourceMeta.name}::${link}`,
      title,
      link,
      sourceName: sourceMeta.name,
      category: sourceMeta.category || "Général",
      summary,
      publishedAt: dateText || "",
      timestamp,
      image
    });
  }

  return items;
}

async function fetchFeedWithRedirects(url, timeoutMs = 8000, maxRedirects = 4) {
  let currentUrl = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isSafeExternalUrl(currentUrl)) {
      throw new Error("URL de flux non autorisée ou locale.");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; LeFilRSS/1.0; +https://workers.dev)",
          "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
          "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.8"
        }
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) throw new Error("Redirection sans cible.");
        currentUrl = new URL(location, currentUrl).href;
        continue;
      }

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const contentLength = Number(response.headers.get("content-length") || "0");
      if (contentLength > 2_500_000) {
        throw new Error("Flux trop volumineux.");
      }

      const text = await response.text();
      if (text.length > 2_500_000) {
        throw new Error("Réponse flux tronquée.");
      }
      return text;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("Trop de redirections.");
}

async function handleFeeds(request) {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type"
      }
    });
  }

  let requestedSources = [];

  try {
    if (request.method === "POST") {
      const body = await request.json().catch(() => null);
      if (body && Array.isArray(body.sources) && body.sources.length > 0) {
        requestedSources = body.sources;
      }
    } else if (request.method === "GET") {
      const reqUrl = new URL(request.url);
      const singleUrl = reqUrl.searchParams.get("url");
      if (singleUrl) {
        requestedSources = [{
          id: "custom-url",
          name: reqUrl.searchParams.get("name") || "Source",
          category: reqUrl.searchParams.get("category") || "Actualités",
          url: singleUrl,
          enabled: true
        }];
      }
    } else {
      return new Response(JSON.stringify({ success: false, error: "Méthode non autorisée." }), {
        status: 405,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }
  } catch (_) {
    requestedSources = [];
  }

  const activeSources = (requestedSources.length ? requestedSources : DEFAULT_SOURCES)
    .filter((s) => s && s.enabled !== false && isSafeExternalUrl(s.url))
    .slice(0, 30);

  const feedStatuses = [];
  const allArticles = [];
  const seenLinks = new Set();

  await Promise.all(
    activeSources.map(async (src) => {
      const label = plainText(src.name || src.url);
      try {
        const xmlText = await fetchFeedWithRedirects(src.url, 8000, 4);
        const parsedItems = parseFeedXml(xmlText, {
          id: plainText(src.id || label),
          name: label,
          category: plainText(src.category || "Général"),
          url: src.url
        });

        let addedCount = 0;
        for (const item of parsedItems) {
          if (seenLinks.has(item.link)) continue;
          seenLinks.add(item.link);
          allArticles.push(item);
          addedCount++;
        }

        feedStatuses.push({
          id: src.id || label,
          name: label,
          category: plainText(src.category || "Général"),
          ok: true,
          count: addedCount
        });
      } catch (err) {
        feedStatuses.push({
          id: src.id || label,
          name: label,
          category: plainText(src.category || "Général"),
          ok: false,
          error: err && err.message ? err.message : "Erreur de récupération"
        });
      }
    })
  );

  allArticles.sort((a, b) => b.timestamp - a.timestamp);

  return new Response(
    JSON.stringify({
      success: true,
      fetchedAt: new Date().toISOString(),
      articleCount: allArticles.length,
      articles: allArticles,
      feeds: feedStatuses
    }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
      }
    }
  );
}

function extractMetaContent(html, attrName, attrValue) {
  const rx1 = new RegExp(`<meta[^>]+${attrName}=["']${attrValue}["'][^>]+content=["']([^"']*)["'][^>]*>`, "i");
  const rx2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+${attrName}=["']${attrValue}["'][^>]*>`, "i");
  const m = rx1.exec(html) || rx2.exec(html);
  return m ? decodeEntities(m[1]).trim() : "";
}

function detectPaywallOrBotBlock(html, textLen) {
  const lower = html.toLowerCase();
  const hasPaywallMarker =
    /paywall|abonnez-vous|contenu réservé aux abonnés|réservé aux abonnés|subscribe to read|already a subscriber/i.test(html);
  const hasBotMarker =
    /cf-browser-verification|captcha|access denied|datadome|px-captcha|enable javascript and cookies/i.test(lower);
  if (hasBotMarker && textLen < 400) {
    return { blocked: true, reason: "Protection anti-robot ou vérification active sur la page d'origine." };
  }
  if (hasPaywallMarker && textLen < 650) {
    return { blocked: true, reason: "Article probablement réservé aux abonnés (paywall)." };
  }
  return { blocked: false, reason: "" };
}

function sanitizeEditorialHtml(rawHtml, baseUrl) {
  let cleaned = rawHtml
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/<(?:script|style|noscript|iframe|object|embed|form|button|input|nav|header|footer|aside|svg|canvas)[^>]*>[\s\S]*?<\/(?:script|style|noscript|iframe|object|embed|form|button|input|nav|header|footer|aside|svg|canvas)>/gi, "")
    .replace(/<a[^>]*>([\s\S]*?)<\/a>/gi, "$1");

  const allowedTags = new Set(["p", "h2", "h3", "h4", "ul", "ol", "li", "blockquote", "figure", "figcaption", "img", "strong", "em", "br"]);

  cleaned = cleaned.replace(/<(\/?)([a-z0-9]+)([^>]*)>/gi, (match, slash, tagName, attrs) => {
    const tag = tagName.toLowerCase();
    if (!allowedTags.has(tag)) return "";
    if (slash) return `</${tag}>`;

    if (tag === "img") {
      const srcM = /(?:src|data-src)=["']([^"']+)["']/i.exec(attrs);
      const altM = /alt=["']([^"']*)["']/i.exec(attrs);
      const src = normalizeUrl(srcM ? srcM[1] : "", baseUrl);
      if (!src || isUnwantedImage(src)) return "";
      const alt = plainText(altM ? altM[1] : "").replace(/"/g, "&quot;");
      return `<img src="${src}" alt="${alt}" loading="lazy" referrerpolicy="no-referrer" />`;
    }

    if (tag === "br") return "<br />";
    return `<${tag}>`;
  });

  cleaned = cleaned.replace(/<(p|h2|h3|h4|blockquote|li)[^>]*>\s*<\/\1>/gi, "");
  return cleaned.trim();
}

function extractEditorialSection(html, baseUrl) {
  const candidates = [];
  const containerRx = /<(?:article|main)[^>]*>([\s\S]*?)<\/(?:article|main)>/gi;
  let m;
  while ((m = containerRx.exec(html)) !== null) {
    const body = m[1];
    const pMatches = body.match(/<p[^>]*>[\s\S]*?<\/p>/gi) || [];
    const meaningfulParagraphs = pMatches
      .map((p) => ({ html: p, text: plainText(p) }))
      .filter((entry) => entry.text.length >= 45 && !/cookies|newsletter|mentions légales|publicité/i.test(entry.text));

    if (meaningfulParagraphs.length >= 2) {
      const joinedHtml = meaningfulParagraphs.map((entry) => entry.html).join("\n");
      const sanitized = sanitizeEditorialHtml(joinedHtml, baseUrl);
      const cleanText = plainText(sanitized);
      candidates.push({ html: sanitized, text: cleanText, score: cleanText.length });
    }
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0];
  }

  const allP = html.match(/<p[^>]*>[\s\S]*?<\/p>/gi) || [];
  const fallbackParas = allP
    .map((p) => ({ html: p, text: plainText(p) }))
    .filter((entry) => entry.text.length >= 55 && !/cookies|newsletter|abonnez-vous|copyright/i.test(entry.text))
    .slice(0, 14);

  if (fallbackParas.length >= 2) {
    const joined = fallbackParas.map((e) => e.html).join("\n");
    const sanitized = sanitizeEditorialHtml(joined, baseUrl);
    return { html: sanitized, text: plainText(sanitized), score: plainText(sanitized).length };
  }

  return { html: "", text: "", score: 0 };
}

async function fetchArticlePage(targetUrl, timeoutMs = 9000, maxRedirects = 4) {
  let currentUrl = targetUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isSafeExternalUrl(currentUrl)) {
      throw new Error("Destination d'article non autorisée.");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; LeFilRSSReader/1.0)",
          "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.7"
        }
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) throw new Error("Redirection invalide.");
        currentUrl = new URL(location, currentUrl).href;
        continue;
      }

      if (!response.ok) {
        throw new Error(`Site distant indisponible (HTTP ${response.status}).`);
      }

      const contentType = (response.headers.get("content-type") || "").toLowerCase();
      if (contentType && !contentType.includes("text/html") && !contentType.includes("application/xhtml+xml")) {
        throw new Error("Le type de contenu retourné n'est pas une page HTML.");
      }

      const contentLength = Number(response.headers.get("content-length") || "0");
      if (contentLength > 2_000_000) {
        throw new Error("Page article trop volumineuse.");
      }

      const html = await response.text();
      if (html.length > 2_000_000) {
        throw new Error("Contenu HTML tronqué.");
      }

      return { html, finalUrl: currentUrl };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("Trop de redirections lors de l'ouverture de l'article.");
}

async function handleArticle(request) {
  const reqUrl = new URL(request.url);
  const targetUrl = reqUrl.searchParams.get("url") || "";

  if (!isSafeExternalUrl(targetUrl)) {
    return new Response(
      JSON.stringify({
        success: false,
        error: "URL d'article invalide ou non autorisée (HTTP/HTTPS public uniquement)."
      }),
      { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } }
    );
  }

  try {
    const { html, finalUrl } = await fetchArticlePage(targetUrl, 9000, 4);

    if (!html || !/<html|<body|<article|<p/i.test(html)) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "HTML invalide ou inexploitable.",
          canonicalUrl: finalUrl
        }),
        { status: 422, headers: { "Content-Type": "application/json; charset=utf-8" } }
      );
    }

    const ogTitle = extractMetaContent(html, "property", "og:title");
    const h1Match = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
    const titleTagMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    const title = plainText(ogTitle || (h1Match && h1Match[1]) || (titleTagMatch && titleTagMatch[1]) || "");

    const siteName = extractMetaContent(html, "property", "og:site_name") || new URL(finalUrl).hostname;
    const byline =
      extractMetaContent(html, "name", "author") ||
      extractMetaContent(html, "property", "article:author") ||
      "";
    const publishedTime =
      extractMetaContent(html, "property", "article:published_time") ||
      extractMetaContent(html, "name", "date") ||
      "";
    const excerpt =
      extractMetaContent(html, "property", "og:description") ||
      extractMetaContent(html, "name", "description") ||
      "";
    const rawImage =
      extractMetaContent(html, "property", "og:image") ||
      extractMetaContent(html, "name", "twitter:image") ||
      "";
    const image = normalizeUrl(rawImage, finalUrl);

    const extracted = extractEditorialSection(html, finalUrl);
    const blockCheck = detectPaywallOrBotBlock(html, extracted.text.length);

    if (!extracted.html || extracted.text.length < 120) {
      return new Response(
        JSON.stringify({
          success: false,
          error: blockCheck.blocked
            ? blockCheck.reason
            : "Contenu éditorial introuvable ou protégé sur la page d'origine.",
          title,
          byline,
          siteName,
          excerpt,
          image,
          publishedTime,
          canonicalUrl: finalUrl
        }),
        { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } }
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        title,
        byline,
        siteName,
        excerpt,
        contentHtml: extracted.html,
        textContent: extracted.text,
        image,
        publishedTime,
        canonicalUrl: finalUrl,
        notice: blockCheck.blocked ? blockCheck.reason : ""
      }),
      { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const isTimeout = err && err.name === "AbortError";
    return new Response(
      JSON.stringify({
        success: false,
        error: isTimeout
          ? "Délai dépassé lors de la récupération de l'article."
          : (err && err.message ? err.message : "Article inaccessible."),
        canonicalUrl: targetUrl
      }),
      { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } }
    );
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/api/feeds") {
      return handleFeeds(request);
    }

    if (url.pathname === "/api/article") {
      return handleArticle(request);
    }

    if (env && env.ASSETS && typeof env.ASSETS.fetch === "function") {
      return env.ASSETS.fetch(request);
    }

    return new Response("Not Found", { status: 404 });
  }
};
