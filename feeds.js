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

function decodeXmlEntities(str) {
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

function stripTagsToText(htmlOrXml) {
  return decodeXmlEntities(htmlOrXml || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeUrl(raw, baseUrl) {
  if (!raw) return "";
  const cleaned = decodeXmlEntities(String(raw)).trim();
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
    const rx = new RegExp(`<${escaped}(?:\s[^>]*)?>([\s\S]*?)<\/${escaped}>`, "i");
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
  return normalizeUrl(textLink, baseUrl);
}

function parseFeedXml(xmlText, sourceMeta) {
  const items = [];
  const itemMatches = xmlText.match(/<(?:item|entry)(?:\s[^>]*)?>[\s\S]*?<\/(?:item|entry)>/gi) || [];

  for (const block of itemMatches) {
    const rawTitle = extractTagValue(block, ["title"]);
    const title = stripTagsToText(rawTitle);
    if (!title) continue;

    let link = normalizeUrl(extractTagValue(block, ["link"]), sourceMeta.url);
    if (!link) {
      link = extractAtomLink(block, sourceMeta.url);
    }
    if (!link || !isSafeExternalUrl(link)) continue;

    const rawDesc = extractTagValue(block, ["content:encoded", "description", "summary", "content"]);
    const summary = stripTagsToText(rawDesc).slice(0, 280);
    const rawDate = extractTagValue(block, ["pubDate", "published", "updated", "dc:date"]);
    const dateText = stripTagsToText(rawDate);
    const parsedTs = dateText ? Date.parse(dateText) : NaN;
    const timestamp = Number.isFinite(parsedTs) ? parsedTs : 0;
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
          "User-Agent": "LeFilRSS/1.0 (+https://erwanpicaud-a11y.github.io/le-fil-rss/)",
          "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml, */*"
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

export async function onRequest(context) {
  const { request } = context;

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
      const label = stripTagsToText(src.name || src.url);
      try {
        const xmlText = await fetchFeedWithRedirects(src.url, 8000, 4);
        const parsedItems = parseFeedXml(xmlText, {
          id: stripTagsToText(src.id || label),
          name: label,
          category: stripTagsToText(src.category || "Général"),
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
          category: stripTagsToText(src.category || "Général"),
          ok: true,
          count: addedCount
        });
      } catch (err) {
        feedStatuses.push({
          id: src.id || label,
          name: label,
          category: stripTagsToText(src.category || "Général"),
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
