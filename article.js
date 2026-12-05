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

function isSafeArticleUrl(rawUrl) {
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

function plainText(html) {
  return decodeEntities(html || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveUrl(raw, baseUrl) {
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
      const src = resolveUrl(srcM ? srcM[1] : "", baseUrl);
      if (!src || /1x1|pixel|tracker|logo|icon/i.test(src)) return "";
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
      .map((p) => ({
        html: p,
        text: plainText(p)
      }))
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
    if (!isSafeArticleUrl(currentUrl)) {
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
          "User-Agent": "LeFilRSSReader/1.0 (+https://erwanpicaud-a11y.github.io/le-fil-rss/)",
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

export async function onRequest(context) {
  const { request } = context;
  const reqUrl = new URL(request.url);
  const targetUrl = reqUrl.searchParams.get("url") || "";

  if (!isSafeArticleUrl(targetUrl)) {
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
    const image = resolveUrl(rawImage, finalUrl);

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
