// Recherche sans compte sur PC : même logique que src/lib/wikidata.ts sur Android et iPad.
// Wikidata (la base libre de Wikipédia) connaît les titres dans toutes les langues, les studios et les acteurs.
// Utilisée quand aucune clé TMDB n'est enregistrée. Seuls les mots recherchés et des identifiants Wikidata partent :
// rien sur le serveur IPTV.
const { readLimited } = require('./xtream.cjs')
const { t, getLang } = require('./i18n.cjs')

// en développement, le faux serveur peut remplacer Wikidata (NOVA_WIKIDATA_BASE) ; jamais dans l'application installée
const BASE = (!require('electron').app.isPackaged && process.env.NOVA_WIKIDATA_BASE) || 'https://query.wikidata.org/sparql'
// Wikimedia demande aux applications de donner une page de contact ; sinon, une dizaine de recherches par minute seulement
const AGENT = 'CocoIPTV/1.0 (https://github.com/t4emo/coco-iptv)'
const MAX_BYTES = 8 * 1024 * 1024
const TTL = 24 * 3600 * 1000
const MAX_WORKS = 400 // titres d'un acteur ou d'un studio, les plus connus d'abord
const SEP = '\u001F' // sépare les titres d'une même ligne : ne peut pas se trouver dans un titre

// ---------- requêtes ----------
const SELECT = `SELECT ?i ?k ?n (COALESCE(MIN(?l1), MIN(?l2), MIN(?l3)) AS ?name) (MIN(?d1) AS ?d) (MIN(?o) AS ?orig) (MIN(?yr) AS ?y)
  (MIN(?m) AS ?tm) (MIN(?s) AS ?tt) (GROUP_CONCAT(DISTINCT ?a; separator="\\u001F") AS ?aka)`
/** Détails de chaque fiche trouvée (%hits) : nom, description, identifiants TMDB (P4947 film, P4983 série), date de
 *  sortie, titre original et noms étrangers. Réunis par UNION : avec des OPTIONAL, dates, titres et langues se
 *  multiplient entre eux, et un nom comme « disney » prend 17 secondes. Les calculs (YEAR, STR) se font ici : dans
 *  MIN ou GROUP_CONCAT, une seule ligne vide annulerait tout le résultat. */
const DETAILS = (lang, names) => `INCLUDE %hits.
  { ?i rdfs:label ?l1 FILTER(LANG(?l1) = "${lang}") }
  UNION { ?i rdfs:label ?l2 FILTER(LANG(?l2) = "en") }
  UNION { ?i rdfs:label ?l3 FILTER(LANG(?l3) = "mul") }
  UNION { ?i schema:description ?d1 FILTER(LANG(?d1) = "${lang}") }
  UNION { ?i wdt:P4947 ?m } UNION { ?i wdt:P4983 ?s }
  UNION { ?i wdt:P577 ?t1 BIND(YEAR(?t1) AS ?yr) } UNION { ?i wdt:P580 ?t2 BIND(YEAR(?t2) AS ?yr) } UNION { ?i wdt:P1476 ?o }
  ${names.split('|').map((prop) => `UNION { ?i ${prop} ?t3 FILTER(LANG(?t3) IN ("fr","en","es","de","it","pt","nl","pl","tr","ar","mul")) BIND(STR(?t3) AS ?a) }`).join(' ')}`
const query = (hits, lang, names) => `${SELECT} WITH { ${hits} } AS %hits WHERE { ${DETAILS(lang, names)} } GROUP BY ?i ?k ?n`

/** Recherche plein texte de Wikidata, limitée aux fiches qui ont un de ces identifiants TMDB. */
const FIND = (words, props, max) => `SERVICE wikibase:mwapi {
    bd:serviceParam wikibase:endpoint "www.wikidata.org"; wikibase:api "Search"; wikibase:limit ${max};
      mwapi:srsearch "${words} haswbstatement:${props}"; mwapi:srlimit "${max}".
    ?i wikibase:apiOutputItem mwapi:title. ?n wikibase:apiOrdinal true. }`

/** Titres, acteurs (P4985) et studios ou chaînes (P11806, P13128) en une seule demande. */
const searchQuery = (words, lang) => query(`SELECT ?i ?k ?n WHERE {
  { ${FIND(words, 'P4947|P4983', 20)} BIND("t" AS ?k) }
  UNION { ${FIND(words, 'P4985|P11806|P13128', 12)} BIND(IF(EXISTS { ?i wdt:P4985 [] }, "p", "c") AS ?k) } }`, lang, 'rdfs:label|skos:altLabel')

/** Une personne ou un studio (« self ») et ses titres, les plus connus d'abord (nombre de pages Wikipédia).
 *  Chaque lien porte sa popularité : écrit autrement, Wikidata parcourt toutes ses fiches et ne répond pas à temps.
 *  Les titres sans identifiant TMDB sont écartés à la lecture. */
const worksQuery = (id, links, lang) => query(`SELECT ?i ?k ?n WHERE {
  { BIND(wd:Q${id} AS ?i) BIND("self" AS ?k) BIND(1 AS ?n) }
  UNION { SELECT ?i ?k (MIN(?r) AS ?n) WHERE {
    ${links.map(([k, prop, rank]) => `{ ?i ${prop} wd:Q${id}; wikibase:sitelinks ?links. BIND("${k}" AS ?k) BIND(${rank} - ?links AS ?r) }`).join(' UNION ')}
  } GROUP BY ?i ?k ORDER BY ?n LIMIT ${MAX_WORKS} } }`, lang, 'rdfs:label')
// rôle, propriété Wikidata, rang (plus grand : affiché après) ; joué ou doublé, réalisé ou créé
const PERSON = [['cast', 'wdt:P161', 0], ['cast', 'wdt:P725', 0], ['director', 'wdt:P57', 0], ['director', 'wdt:P170', 0]]
// produit ou diffusé d'abord, puis seulement distribué (Netflix distribue aussi « Matrix »)
const COMPANY = [['work', 'wdt:P272', 0], ['work', 'wdt:P449', 0], ['work', 'wdt:P750', 1000]]

// ---------- lecture des réponses ----------
const LATIN_MARKS = /[\u0300-\u036f]/g
const fold = (s) => s.normalize('NFD').replace(LATIN_MARKS, '').normalize('NFC').toLowerCase()
/** Mots tapés, réduits à des lettres et des chiffres : aucun signe spécial n'atteint la requête. */
const clean = (q) => {
  const s = fold(String(q || '').slice(0, 100)).replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim()
  if (!/[\p{L}\p{N}]/u.test(s)) throw new Error(t('tmdbEmpty'))
  return s
}
const checkId = (v) => {
  if (!/^\d{1,10}$/.test(String(v))) throw new Error(t('badId'))
  return String(v)
}
const number = (s) => (/^\d{1,10}$/.test(s || '') ? Number(s) : 0)
const entity = (r) => number(/\/entity\/Q(\d+)$/.exec(r.i || '')?.[1])

/** Film et / ou série : une fiche Wikidata peut avoir les deux identifiants TMDB. */
const works = (r, as) => {
  if (!r.name) return []
  const title = r.name, original = r.orig || ''
  const aka = (r.aka || '').split(SEP).filter((a) => a && a !== title)
  const one = (tmdb, kind) => (tmdb ? [{ tmdb, kind, title, original, year: /^\d{4}$/.test(r.y || '') ? r.y : '', role: '', aka, ...(as ? { as } : {}) }] : [])
  return [...one(number(r.tm), 'movie'), ...one(number(r.tt), 'tv')]
}

function createWikidata() {
  const memo = new Map() // réponses gardées 24 h
  let pausedUntil = 0 // Wikidata a demandé d'attendre : rien ne part avant

  // au plus 2 demandes à la fois (Wikidata en accepte 3)
  let active = 0
  const queue = []
  const slot = () => new Promise((r) => (active < 2 ? (active++, r()) : queue.push(r)))
  const release = () => { const n = queue.shift(); if (n) n(); else active-- }

  async function load(sparql) {
    await slot()
    try {
      if (Date.now() < pausedUntil) throw new Error(t('searchTooMany'))
      const url = new URL(BASE)
      url.searchParams.set('query', sparql)
      url.searchParams.set('format', 'json')
      // réponse en 1 seconde d'habitude ; Wikidata se bloque parfois sans raison : un second essai, pas plus
      let res
      for (let attempt = 1; !res; attempt++) {
        try {
          res = await fetch(url, { headers: { Accept: 'application/sparql-results+json', 'User-Agent': AGENT }, redirect: 'error', signal: AbortSignal.timeout(10000) })
        } catch {
          if (attempt === 2) throw new Error(t('searchUnreachable'))
        }
      }
      if (res.status === 429 || res.status === 503) {
        const wait = Number(res.headers.get('retry-after')) || 60
        pausedUntil = Date.now() + Math.min(Math.max(wait, 5), 600) * 1000
        throw new Error(t('searchTooMany'))
      }
      if (!res.ok) throw new Error(t('searchUnreachable'))
      try {
        const data = JSON.parse((await readLimited(res, MAX_BYTES)).toString('utf8'))
        const list = Array.isArray(data?.results?.bindings) ? data.results.bindings : []
        return list.map((b) => Object.fromEntries(Object.entries(b || {}).map(([k, v]) => [k, String(v?.value ?? '').slice(0, 4000)])))
      } catch {
        throw new Error(t('searchUnreachable'))
      }
    } finally {
      release()
    }
  }
  /** Même requête pendant 24 h : une seule demande, même si plusieurs écrans la font en même temps. */
  function ask(sparql) {
    const hit = memo.get(sparql)
    if (hit && Date.now() - hit.at < TTL) return hit.rows
    const rows = load(sparql)
    memo.set(sparql, { at: Date.now(), rows })
    rows.catch(() => { if (memo.get(sparql)?.rows === rows) memo.delete(sparql) })
    if (memo.size > 200) memo.delete(memo.keys().next().value)
    return rows
  }

  /** Lignes d'une recherche, d'un seul type (t titre, p personne, c studio), dans l'ordre de Wikidata.
   *  Wikidata cherche aussi dans les descriptions : on ne garde que les noms qui contiennent tous les mots tapés. */
  const search = async (q, k) => {
    const words = clean(q)
    const rows = await ask(searchQuery(words, getLang()))
    const named = (r) => [r.name, r.orig, ...(r.aka || '').split(SEP)].some((n) => n && words.split(' ').every((w) => fold(n).includes(w)))
    return rows.filter((r) => r.k === k && r.name && entity(r) && named(r)).sort((a, b) => Number(a.n) - Number(b.n))
  }
  const about = async (id, links) => {
    const rows = await ask(worksQuery(id, links, getLang()))
    const self = rows.find((r) => r.k === 'self' && r.name)
    if (!self) throw new Error(t('searchNotFound'))
    return { self, rows: rows.filter((r) => r.k !== 'self').sort((a, b) => Number(a.n) - Number(b.n)) }
  }

  return {
    /** Films et séries par titre, dans toutes les langues. */
    async searchTitles(q) {
      return (await search(q, 't')).flatMap((r) => works(r))
    },
    async searchPeople(q) {
      return (await search(q, 'p')).map((r) => ({ id: entity(r), name: r.name, photo: '', department: r.d || '', knownFor: [] }))
    },
    async searchCompanies(q) {
      return (await search(q, 'c')).map((r) => ({ id: entity(r), name: r.name, logo: '', country: r.d || '' }))
    },
    async person(id) {
      const pid = checkId(id)
      const { self, rows } = await about(pid, PERSON)
      return { id: Number(pid), name: self.name, photo: '', department: self.d || '', credits: rows.flatMap((r) => works(r, r.k === 'director' ? 'director' : 'cast')) }
    },
    async company(id) {
      const cid = checkId(id)
      const { self, rows } = await about(cid, COMPANY)
      return { id: Number(cid), name: self.name, logo: '', credits: rows.flatMap((r) => works(r)) }
    },
  }
}

module.exports = { createWikidata, wikidata: createWikidata() }
