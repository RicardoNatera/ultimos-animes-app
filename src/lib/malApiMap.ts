/**
 * Conversión entre lo que devuelve la API oficial de My Anime List (v2) y los
 * datos que ya usa la app (los mismos textos que se leían de su web).
 */

export type MalApiNode = {
  id: number;
  title: string;
  main_picture?: { medium?: string; large?: string };
  start_date?: string;
  mean?: number;
  media_type?: string;
  status?: string;
  num_episodes?: number;
  rating?: string;
  broadcast?: { day_of_the_week?: string; start_time?: string };
  alternative_titles?: { synonyms?: string[]; en?: string; ja?: string };
};

export type MalDetails = {
  title: string;
  url: string;
  image: string;
  type: string;
  episodes: number | null;
  status: string;
  score: number | null;
  rating: string | null;
  duration: string | null;
  broadcast: string | null;
  aired: string | null;
};

export type MalCandidate = { id: number; title: string };

/** Campos que se piden para el calendario y las fichas. */
export const MAL_API_FIELDS = "start_date,mean,media_type,status,num_episodes,broadcast,rating";

/** Campos que se piden al buscar (para comparar también con títulos alternativos). */
export const MAL_SEARCH_FIELDS = "alternative_titles";

const STATUS: Record<string, string> = {
  currently_airing: "Currently Airing",
  finished_airing: "Finished Airing",
  not_yet_aired: "Not yet aired",
};

const MEDIA_TYPE: Record<string, string> = {
  tv: "TV",
  ona: "ONA",
  ova: "OVA",
  movie: "Movie",
  special: "Special",
  tv_special: "TV Special",
  music: "Music",
  cm: "CM",
  pv: "PV",
  unknown: "Unknown",
};

const RATING: Record<string, string> = {
  g: "G - All Ages",
  pg: "PG - Children",
  pg_13: "PG-13 - Teens 13 or older",
  r: "R - 17+ (violence & profanity)",
  "r+": "R+ - Mild Nudity",
  rx: "Rx - Hentai",
};

const DAYS_ES: Record<string, string> = {
  monday: "Lunes",
  tuesday: "Martes",
  wednesday: "Miércoles",
  thursday: "Jueves",
  friday: "Viernes",
  saturday: "Sábado",
  sunday: "Domingo",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const lookup = (table: Record<string, string>, key: string | undefined): string | undefined =>
  key !== undefined && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;

/** { friday, "22:30" } -> "Fridays at 22:30 (JST)", el mismo texto que da la web de MAL. */
export function broadcastText(broadcast: MalApiNode["broadcast"]): string | null {
  const day = broadcast?.day_of_the_week;
  if (!day || !lookup(DAYS_ES, day)) return null;

  const name = day.charAt(0).toUpperCase() + day.slice(1);
  return `${name}s at ${broadcast?.start_time || "Unknown"} (JST)`;
}

/** "2026-10-02" -> "Oct 2, 2026" · "2026-10" -> "Oct 2026" · "2026" -> "2026". */
export function airedText(startDate: string | undefined): string | null {
  if (!startDate) return null;

  const full = startDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (full) {
    const month = MONTHS[Number(full[2]) - 1];
    return month ? `${month} ${Number(full[3])}, ${full[1]}` : null;
  }

  const partial = startDate.match(/^(\d{4})-(\d{2})$/);
  if (partial) {
    const month = MONTHS[Number(partial[2]) - 1];
    return month ? `${month} ${partial[1]}` : null;
  }

  return /^\d{4}$/.test(startDate) ? startDate : null;
}

export function nodeToDetails(node: MalApiNode): MalDetails {
  return {
    title: node.title,
    url: `https://myanimelist.net/anime/${node.id}`,
    image: node.main_picture?.large ?? node.main_picture?.medium ?? "",
    type: lookup(MEDIA_TYPE, node.media_type) ?? "TV",
    // La API devuelve 0 cuando no se sabe cuántos episodios son
    episodes: node.num_episodes ? node.num_episodes : null,
    status: lookup(STATUS, node.status) ?? "",
    score: typeof node.mean === "number" ? node.mean : null,
    rating: lookup(RATING, node.rating) ?? null,
    duration: null,
    broadcast: broadcastText(node.broadcast),
    aired: airedText(node.start_date),
  };
}

/** Elemento del calendario (día en hora de Japón, en español), o null si no encaja. Incluye los que aún no se han estrenado. */
export function nodeToListItem(
  node: MalApiNode
): { malId: number; title: string; image: string; day: string } | null {
  if (node.status !== "currently_airing" && node.status !== "not_yet_aired") return null;

  const day = lookup(DAYS_ES, node.broadcast?.day_of_the_week);
  if (!day) return null;

  return {
    malId: node.id,
    title: node.title,
    image: node.main_picture?.large ?? node.main_picture?.medium ?? "",
    day,
  };
}

/** Un candidato por cada título (principal, inglés y sinónimos), todos con el mismo id. */
export function nodesToCandidates(nodes: MalApiNode[]): MalCandidate[] {
  const candidates: MalCandidate[] = [];

  for (const node of nodes) {
    const alt = node.alternative_titles;
    const titles = [node.title, alt?.en, ...(alt?.synonyms ?? []).slice(0, 8)];

    for (const title of [...new Set(titles)]) {
      if (typeof title === "string" && title.trim()) {
        candidates.push({ id: node.id, title: title.trim() });
      }
    }
  }

  return candidates;
}

export type MalSeason = "winter" | "spring" | "summer" | "fall";

/** La temporada actual y las anteriores (los animes de 2 o 3 cours siguen en emisión). */
export function seasonsToFetch(now: Date, count = 3): { year: number; season: MalSeason }[] {
  const order: MalSeason[] = ["winter", "spring", "summer", "fall"];
  let year = now.getUTCFullYear();
  let index = Math.floor(now.getUTCMonth() / 3);

  const seasons: { year: number; season: MalSeason }[] = [];
  for (let i = 0; i < count; i++) {
    seasons.push({ year, season: order[index] });
    index--;
    if (index < 0) {
      index = 3;
      year--;
    }
  }

  return seasons;
}