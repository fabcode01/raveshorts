import { NextRequest, NextResponse } from "next/server";
import { INITIAL_SHORTS, ShortItem } from "@/lib/youtube";

export const dynamic = "force-dynamic";

const MEME_QUERIES = [
  "#shorts memes",
  "#shorts memes brasil",
  "#shorts memes engraçados",
  "#shorts memes diarios",
  "#shorts memes viral",
  "#shorts shitpost br",
  "#shorts memes aleatorios",
  "#shorts meme br",
  "#shorts video memes",
  "#shorts compilado de memes",
  "#shorts memes do momento",
  "#shorts memes famosos",
];

const SEARCH_ORDERS = ["relevance", "viewCount", "rating"] as const;

interface SearchItem {
  id?: { videoId?: string };
}

interface VideoApiItem {
  id?: string;
  snippet?: {
    title?: string;
    channelTitle?: string;
  };
  contentDetails?: {
    duration?: string;
  };
  status?: {
    embeddable?: boolean;
    privacyStatus?: string;
  };
}

function parseIsoDurationSec(iso: string): number {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso);
  if (!match) return 0;
  const hours = Number(match[1] || 0);
  const minutes = Number(match[2] || 0);
  const seconds = Number(match[3] || 0);
  return hours * 3600 + minutes * 60 + seconds;
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function getFallbackShorts(excludeSet: Set<string>, limit: number): ShortItem[] {
  const fresh = INITIAL_SHORTS.filter((item) => !excludeSet.has(item.id));
  const pool = fresh.length > 0 ? fresh : INITIAL_SHORTS;
  return shuffle(pool).slice(0, limit);
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const limitRaw = Number(searchParams.get("limit") || 12);
  const limit = Math.min(25, Math.max(1, Number.isFinite(limitRaw) ? limitRaw : 12));
  const excludeParam = searchParams.get("exclude") || "";
  const excludeSet = new Set(
    excludeParam
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );

  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    return NextResponse.json({
      items: getFallbackShorts(excludeSet, limit),
      source: "fallback",
    });
  }

  try {
    const query = MEME_QUERIES[Math.floor(Math.random() * MEME_QUERIES.length)];
    const order = SEARCH_ORDERS[Math.floor(Math.random() * SEARCH_ORDERS.length)];

    const searchUrl = new URL("https://www.googleapis.com/youtube/v3/search");
    searchUrl.searchParams.set("part", "snippet");
    searchUrl.searchParams.set("type", "video");
    searchUrl.searchParams.set("videoDuration", "short");
    searchUrl.searchParams.set("videoEmbeddable", "true");
    searchUrl.searchParams.set("safeSearch", "moderate");
    searchUrl.searchParams.set("regionCode", "BR");
    searchUrl.searchParams.set("relevanceLanguage", "pt");
    searchUrl.searchParams.set("maxResults", "40");
    searchUrl.searchParams.set("order", order);
    searchUrl.searchParams.set("q", query);
    searchUrl.searchParams.set("key", apiKey);

    const searchRes = await fetch(searchUrl.toString(), { cache: "no-store" });
    if (!searchRes.ok) {
      throw new Error(`YouTube search failed: ${searchRes.status}`);
    }

    const searchData = (await searchRes.json()) as { items?: SearchItem[] };
    const candidateIds = Array.from(
      new Set(
        (searchData.items || [])
          .map((item) => item.id?.videoId)
          .filter((id): id is string => Boolean(id) && !excludeSet.has(id!))
      )
    ).slice(0, 40);

    if (candidateIds.length === 0) {
      return NextResponse.json({
        items: getFallbackShorts(excludeSet, limit),
        source: "fallback",
      });
    }

    const videosUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
    videosUrl.searchParams.set("part", "snippet,contentDetails,status");
    videosUrl.searchParams.set("id", candidateIds.join(","));
    videosUrl.searchParams.set("key", apiKey);

    const videosRes = await fetch(videosUrl.toString(), { cache: "no-store" });
    if (!videosRes.ok) {
      throw new Error(`YouTube videos.list failed: ${videosRes.status}`);
    }

    const videosData = (await videosRes.json()) as { items?: VideoApiItem[] };
    const embeddable = (videosData.items || []).filter(
      (v) => v.id && v.status?.embeddable !== false && v.status?.privacyStatus === "public"
    );

    const strictShorts: ShortItem[] = [];
    const relaxedShorts: ShortItem[] = [];

    for (const v of embeddable) {
      const id = v.id!;
      const durationSec = parseIsoDurationSec(v.contentDetails?.duration || "");
      if (durationSec < 4) continue;

      const item: ShortItem = {
        id,
        title: v.snippet?.title || `Short (${id})`,
        channel: v.snippet?.channelTitle || "YouTube Shorts",
      };

      if (durationSec <= 65) {
        strictShorts.push(item);
      } else if (durationSec <= 95) {
        relaxedShorts.push(item);
      }
    }

    const selectedPool = strictShorts.length >= Math.min(4, limit) ? strictShorts : [...strictShorts, ...relaxedShorts];
    if (selectedPool.length === 0) {
      return NextResponse.json({
        items: getFallbackShorts(excludeSet, limit),
        source: "fallback",
      });
    }

    return NextResponse.json({
      items: shuffle(selectedPool).slice(0, limit),
      source: "youtube",
      query,
    });
  } catch (err) {
    console.error("Erro ao buscar Shorts do YouTube:", err);
    return NextResponse.json({
      items: getFallbackShorts(excludeSet, limit),
      source: "fallback",
    });
  }
}
