export interface ShortItem {
  id: string;
  title: string;
  channel: string;
}

export const INITIAL_SHORTS: ShortItem[] = [
  { id: "-GPCySJslwk", title: "Tecnologia #humor #shorts", channel: "H44rd_" },
  { id: "PXiI1AMmDhE", title: "Pov: Idosos Vs tecnologia", channel: "GATO DE TELA" },
  { id: "-6uuECXaNRw", title: "Quando a mãe diz você não é todo mundo", channel: "Marcela Ramos" },
  { id: "izuBO1ds6Mk", title: "Ele tentou ficar rico em 1995", channel: "SERÁ SE" },
  { id: "pOMKGf-zGhk", title: "TECNOLOGIA DE MILHÕES", channel: "Gabriel Ginsicke" },
  { id: "z-RHQmmCgW0", title: "tecnologia #humor #shorts", channel: "H44rd_" },
];

export function extractYoutubeId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed);
    if (url.pathname.includes("/shorts/")) {
      const part = url.pathname.split("/shorts/")[1]?.split("/")[0];
      if (part && part.length >= 11) return part.slice(0, 11);
    }
    if (url.hostname.includes("youtu.be")) {
      const id = url.pathname.replace("/", "").slice(0, 11);
      if (id.length === 11) return id;
    }
    const v = url.searchParams.get("v");
    if (v && v.length >= 11) return v.slice(0, 11);
  } catch {
    return null;
  }
  return null;
}

export function getOrCreateLocalUserId(): string {
  if (typeof window === "undefined") return "server";
  const key = "raveshorts_uid";
  let uid = sessionStorage.getItem(key);
  if (!uid) {
    uid = "u_" + Math.random().toString(36).slice(2, 10);
    sessionStorage.setItem(key, uid);
  }
  return uid;
}

export function computeTargetSec(
  playing: boolean,
  offsetSec: number,
  startedAt: number,
  nowMs: number,
  durationSec?: number
): number {
  const raw =
    !playing || !startedAt
      ? Math.max(0, offsetSec)
      : Math.max(0, offsetSec + (nowMs - startedAt) / 1000);
  if (durationSec && durationSec > 0.5) {
    return raw % durationSec;
  }
  return raw;
}

export function circularTimeDiff(a: number, b: number, durationSec?: number): number {
  const raw = Math.abs(a - b);
  if (!durationSec || durationSec <= 0.5) return raw;
  return Math.min(raw, Math.abs(durationSec - raw));
}

export async function fetchHumorShorts(excludeIds: string[] = [], limit = 12): Promise<ShortItem[]> {
  try {
    const params = new URLSearchParams({ limit: String(limit) });
    if (excludeIds.length > 0) {
      // Keep URL length bounded while avoiding repeats of the most recent shorts
      params.set("exclude", excludeIds.slice(-80).join(","));
    }
    const res = await fetch(`/api/shorts?${params.toString()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { items?: ShortItem[] };
    if (Array.isArray(data.items) && data.items.length > 0) {
      return data.items;
    }
  } catch {}
  const excludeSet = new Set(excludeIds);
  const fresh = INITIAL_SHORTS.filter((item) => !excludeSet.has(item.id));
  const pool = fresh.length > 0 ? fresh : INITIAL_SHORTS;
  return [...pool].sort(() => Math.random() - 0.5).slice(0, limit);
}
