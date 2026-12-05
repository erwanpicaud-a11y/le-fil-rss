import { onRequest as handleFeeds } from "../functions/api/feeds.js";
import { onRequest as handleArticle } from "../functions/api/article.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const context = { request, env, ctx };

    if (url.pathname === "/api/feeds") {
      return handleFeeds(context);
    }

    if (url.pathname === "/api/article") {
      return handleArticle(context);
    }

    if (env && env.ASSETS && typeof env.ASSETS.fetch === "function") {
      return env.ASSETS.fetch(request);
    }

    return new Response("Not Found", { status: 404 });
  }
};
