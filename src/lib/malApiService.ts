import {
  MAL_API_FIELDS,
  MAL_SEARCH_FIELDS,
  nodesToCandidates,
  seasonsToFetch,
  type MalApiNode,
  type MalCandidate,
} from "@/lib/malApiMap";

type GetJson = (path: string, params: Record<string, string | number>) => Promise<unknown>;

const AIRING_TTL_MS = 60 * 60 * 1000; 
const PAGE_LIMIT = 100;
const MAX_PAGES = 10;

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

const isNode = (v: unknown): v is MalApiNode =>
  isObject(v) && typeof v.id === "number" && typeof v.title === "string";

/** La API indica si hay más páginas con paging.next (vacío en la última). */
const hasNextPage = (json: unknown): boolean =>
  isObject(json) &&
  isObject(json.paging) &&
  typeof json.paging.next === "string" &&
  json.paging.next.length > 0;

/** La API envuelve cada anime así: { data: [ { node: {...} } ] } */
function nodesOf(json: unknown): MalApiNode[] {
  if (!isObject(json) || !Array.isArray(json.data)) return [];

  return json.data
    .map((entry) => (isObject(entry) ? entry.node : undefined))
    .filter(isNode);
}

/**
 * Acceso a la API oficial de MAL con caché en memoria: los animes en emisión
 * se piden una vez por hora (3 peticiones) y de ahí salen la lista del calendario
 * y los datos de cada anime, sin una petición por anime.
 */
export function createMalApi({
  getJson,
  now = Date.now,
}: {
  getJson: GetJson;
  now?: () => number;
}) {
  let cache: { at: number; nodes: MalApiNode[]; byId: Map<number, MalApiNode> } | null = null;
  let inFlight: Promise<MalApiNode[]> | null = null;

  async function fetchSeason(year: number, season: string): Promise<MalApiNode[]> {
    const nodes: MalApiNode[] = [];
    let offset = 0;

    for (let page = 0; page < MAX_PAGES; page++) {
      const json = await getJson(`/anime/season/${year}/${season}`, {
        limit: PAGE_LIMIT,
        offset,
        fields: MAL_API_FIELDS,
      });

      const batch = nodesOf(json);
      nodes.push(...batch);

      // Se sigue mientras la API diga que hay más: no se deduce del tamaño de la
      // página, porque puede devolver menos de lo pedido
      if (!hasNextPage(json) || batch.length === 0) break;
      offset += batch.length;
    }

    return nodes;
  }

  /** Animes en emisión (temporada actual y anteriores) y los que se estrenan esta temporada. */
  async function getAiringNodes(): Promise<MalApiNode[]> {
    if (cache && now() - cache.at < AIRING_TTL_MS) return cache.nodes;

    // Si ya hay una petición en curso, todos esperan la misma
    if (!inFlight) {
      inFlight = (async () => {
        const seasons = seasonsToFetch(new Date(now()));
        const results = await Promise.allSettled(
          seasons.map((s) => fetchSeason(s.year, s.season))
        );

        // Si fallaron todas, es un error; si solo falló alguna, se usan las demás
        if (results.every((r) => r.status === "rejected")) {
          const failure = results[0] as PromiseRejectedResult;
          throw failure.reason;
        }

        // En emisión, de cualquiera de las temporadas; "por estrenar" solo de la actual
        // (los de temporadas pasadas que no llegaron a estrenarse son retrasos o cancelados)
        const byId = new Map<number, MalApiNode>();
        results.forEach((result, index) => {
          if (result.status !== "fulfilled") return;

          for (const node of result.value) {
            const airing = node.status === "currently_airing";
            const upcoming = node.status === "not_yet_aired" && index === 0;
            if (airing || upcoming) byId.set(node.id, node);
          }
        });

        const nodes = [...byId.values()];

        // No se guarda una lista vacía (algo pudo ir mal)
        if (nodes.length > 0) cache = { at: now(), nodes, byId };

        return nodes;
      })().finally(() => {
        inFlight = null;
      });
    }

    return inFlight;
  }

  /** Un anime: de la lista en caché si está, o pidiéndolo directamente. */
  async function getAnimeNode(id: number): Promise<MalApiNode> {
    if (cache && now() - cache.at < AIRING_TTL_MS) {
      const cached = cache.byId.get(id);
      if (cached) return cached;
    }

    const json = await getJson(`/anime/${id}`, { fields: MAL_API_FIELDS });
    if (!isNode(json)) throw new Error(`Respuesta inesperada de MAL para el anime ${id}`);

    return json;
  }

  /** Candidatos de una búsqueda por título (con títulos alternativos). */
  async function search(query: string): Promise<MalCandidate[]> {
    const json = await getJson("/anime", {
      q: query,
      limit: 10,
      fields: MAL_SEARCH_FIELDS,
    });

    return nodesToCandidates(nodesOf(json));
  }

  return { getAiringNodes, getAnimeNode, search };
}