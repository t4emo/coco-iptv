// Faux serveur Xtream Codes pour développer sans toucher à un vrai compte.
// Lancement : npm run mock  →  http://localhost:8787  (n'importe quel identifiant, sauf mot de passe "wrong")
const http = require('node:http')

const PORT = Number(process.env.PORT || 8787)
// adresse vue par l'app : MOCK_BASE=http://10.0.2.2:8787 pour l'émulateur Android (10.0.2.2 = le PC)
const BASE = process.env.MOCK_BASE || `http://localhost:${PORT}`
// pas de vidéos ici : la lecture est renvoyée vers un flux de test public d'Apple (plusieurs audios, sous-titres)
const STREAM = process.env.MOCK_STREAM || 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_ts/master.m3u8'

// ---------- générateur pseudo-aléatoire déterministe ----------
let seed = 42
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
const pick = (a) => a[Math.floor(rnd() * a.length)]
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1))
const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)

// ---------- images SVG générées ----------
const PALETTES = [
  ['#1e1b4b', '#7c3aed', '#f472b6'], ['#0c4a6e', '#0ea5e9', '#a5f3fc'], ['#450a0a', '#dc2626', '#fbbf24'],
  ['#052e16', '#16a34a', '#bef264'], ['#1c1917', '#ea580c', '#fde68a'], ['#172554', '#2563eb', '#c4b5fd'],
  ['#3b0764', '#c026d3', '#fda4af'], ['#042f2e', '#0d9488', '#99f6e4'], ['#18181b', '#52525b', '#e4e4e7'],
]
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
function wrap(title, max) {
  const words = title.split(' '); const lines = []; let cur = ''
  for (const w of words) { if ((cur + ' ' + w).trim().length > max && cur) { lines.push(cur); cur = w } else cur = (cur + ' ' + w).trim() }
  if (cur) lines.push(cur); return lines.slice(0, 3)
}
function poster(title, w = 400, h = 600, sub = '') {
  const h0 = hash(title); const [a, b, c] = PALETTES[h0 % PALETTES.length]
  const cx = 60 + (h0 % 280), cy = 120 + (h0 % 260), r = 90 + (h0 % 120)
  const lines = wrap(title.toUpperCase(), w > h ? 22 : 13)
  const fs = w > h ? 64 : 40
  const ty = w > h ? h * 0.72 : h * 0.68
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>
<radialGradient id="r"><stop offset="0" stop-color="${c}" stop-opacity=".85"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>
<linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset=".45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".75"/></linearGradient></defs>
<rect width="100%" height="100%" fill="url(#g)"/><circle cx="${(cx / 400) * w}" cy="${(cy / 600) * h}" r="${(r / 400) * w}" fill="url(#r)"/>
<circle cx="${w * 0.8}" cy="${h * 0.2}" r="${w * 0.12}" fill="none" stroke="${c}" stroke-opacity=".35" stroke-width="3"/>
<rect width="100%" height="100%" fill="url(#f)"/>
${lines.map((l, i) => `<text x="${w * 0.08}" y="${ty + i * fs * 1.05}" font-family="Arial Black,Arial,sans-serif" font-weight="900" font-size="${fs}" fill="#fff">${esc(l)}</text>`).join('')}
${sub ? `<text x="${w * 0.08}" y="${h * 0.93}" font-family="Arial,sans-serif" font-size="${fs * 0.4}" fill="#fff" fill-opacity=".7" letter-spacing="4">${esc(sub)}</text>` : ''}
</svg>`
}
function logo(name) {
  const h0 = hash(name); const [a, b] = PALETTES[h0 % PALETTES.length]
  const short = name.replace(/[^A-Z0-9+ ]/gi, '').split(' ').map((w) => w[0]).join('').slice(0, 3) || name.slice(0, 2)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${b}"/><stop offset="1" stop-color="${a}"/></linearGradient></defs>
<rect x="16" y="16" width="224" height="224" rx="56" fill="url(#g)"/>
<text x="128" y="150" text-anchor="middle" font-family="Arial Black,Arial,sans-serif" font-weight="900" font-size="${short.length > 2 ? 64 : 84}" fill="#fff">${esc(short.toUpperCase())}</text></svg>`
}

// ---------- catalogue ----------
const now = Math.floor(Date.now() / 1000)
const liveCats = ['Généralistes', 'Sport', 'Info', 'Cinéma', 'Jeunesse', 'Documentaires', 'Musique', 'Monde']
  .map((n, i) => ({ category_id: String(i + 1), category_name: n, parent_id: 0 }))
const channelNames = {
  1: ['Coco Une', 'Alpha TV', 'Horizon', 'Canal Lumière', 'Télé Lac', 'Rive Gauche', 'Prisme'],
  2: ['Sport Arena', 'Sport Arena 2', 'Goal TV', 'Tennis Max', 'Moto GP Live', 'Velo+'],
  3: ['Info 24', 'Monde Direct', 'Éco News', 'Météo Plus'],
  4: ['Ciné Club', 'Ciné Action', 'Ciné Frisson', 'Ciné Famille', 'Cinéma Classique'],
  5: ['Kids Zone', 'Toons', 'Petits Loups'],
  6: ['Planète Bleue', 'Histoire TV', 'Science Lab', 'Voyages'],
  7: ['Hits FM TV', 'Jazz Lounge', 'Rock Station'],
}
const live = []
let sid = 1000
for (const [cat, names] of Object.entries(channelNames)) {
  for (const name of names) {
    sid++
    live.push({ num: live.length + 1, name, stream_type: 'live', stream_id: sid, stream_icon: `${BASE}/img/logo/${sid}.svg`, epg_channel_id: `ch${sid}`, added: String(now - int(1, 400) * 86400), category_id: cat, custom_sid: '', tv_archive: 0, direct_source: '', tv_archive_duration: 0 })
  }
}
// comme un vrai abonnement : des milliers de chaînes (la liste ne doit dessiner que celles visibles)
for (let i = 1; i <= 5000; i++) {
  sid++
  live.push({ num: live.length + 1, name: `Monde ${String(i).padStart(4, '0')}`, stream_type: 'live', stream_id: sid, stream_icon: '', epg_channel_id: '', added: String(now - 86400), category_id: '8', custom_sid: '', tv_archive: 0, direct_source: '', tv_archive_duration: 0 })
}
const showTitles = ['Le Journal', 'Matinale', 'Grand Format', 'Magazine Découverte', 'Le Débat', 'Ciné Soirée', 'Les Pros du Direct', 'Docu : Les Océans', 'Talk Show', 'Météo', 'Série : Les Voisins', 'Concert Live', 'Dessin animé', 'Résumé des matchs', 'Reportage']

const movieCats = ['Nouveautés', 'Action', 'Comédie', 'Drame', 'Science-Fiction', 'Animation', 'Thriller', 'Documentaire', 'XXX Adultes']
  .map((n, i) => ({ category_id: String(10 + i), category_name: n, parent_id: 0 }))
const A = ['Ombre', 'Rivage', 'Horizon', 'Empire', 'Frontière', 'Mémoire', 'Tempête', 'Lumière', 'Silence', 'Écho', 'Royaume', 'Orbite', 'Signal', 'Dernier Été', 'Nuit Blanche', 'Code', 'Faille', 'Vertige', 'Promesse', 'Spirale']
const B = ['de Minuit', 'Perdu', 'Infini', 'du Nord', 'Rouge', 'Fantôme', 'Éternel', 'Sauvage', 'Interdit', 'd\'Argent', 'Final', 'Secret', 'Brisé', 'des Anges', '2049', 'Zéro']
const firsts = ['Léa', 'Thomas', 'Inès', 'Hugo', 'Camille', 'Noah', 'Jade', 'Louis', 'Sarah', 'Malik', 'Chloé', 'Yanis']
const lasts = ['Martin', 'Dubois', 'Moreau', 'Laurent', 'Garnier', 'Rousseau', 'Fontaine', 'Mercier', 'Blanc', 'Perrin']
const person = () => `${pick(firsts)} ${pick(lasts)}`
const plots = [
  'Quand un signal mystérieux est capté au large des côtes, une équipe de scientifiques part enquêter et découvre une vérité qui pourrait tout changer.',
  'Deux frères que tout oppose doivent traverser le pays ensemble pour honorer la dernière volonté de leur père.',
  'Une détective au passé trouble reprend une affaire classée depuis vingt ans, au risque de réveiller de vieux fantômes.',
  'Dans une ville où il ne fait jamais jour, un jeune livreur se retrouve au cœur d\'une conspiration qui le dépasse.',
  'Une famille ordinaire voit sa vie basculer le jour où leur fille révèle un don extraordinaire.',
  'Après un krach mondial, une poignée de survivants tente de reconstruire une société sur une île isolée.',
  'Un chef cuisinier déchu ouvre un food truck dans les Alpes et retrouve le goût de vivre.',
  'Une course contre la montre s\'engage lorsqu\'un pirate informatique menace de plonger l\'Europe dans le noir.',
]
const TITLES = ["L'Ombre de Minuit", "Le Dernier Rivage", "Horizon Perdu", "L'Empire du Nord", "La Frontière", "Mémoire Vive", "Tempête Rouge", "La Cité de Lumière", "Le Silence des Glaces", "Écho Fantôme", "Le Royaume Oublié", "Orbite Zéro", "Signal Faible", "Un Dernier Été", "Nuit Blanche", "Code Noir", "La Faille", "Vertige", "La Promesse", "Spirale", "Les Anges de Verre", "Projet Atlas", "Le Cinquième Jour", "Sous la Glace", "Les Veilleurs", "Ligne de Fuite", "Le Prix du Silence", "Opération Phénix", "Les Sentinelles", "Point de Rupture", "Le Voyageur", "Les Âmes Grises", "Coeur de Pierre", "La Dernière Note", "Les Rêveurs", "Hors Limites", "La Traversée", "Brume", "L'Héritière", "Le Pacte", "Mirage", "Zone Interdite", "Les Insoumis", "Chute Libre", "Après la Pluie", "Le Bal des Ombres", "Les Oubliés", "Odyssée 2049", "Lune Rouge", "Le Phare", "Ciel de Feu", "La Planque", "Le Grand Saut", "Les Indomptables", "Double Jeu", "Le Jardin Secret", "Les Loups de Montagne", "Évasion", "Le Dernier Train", "Vent du Sud", "Les Naufragés", "L'Algorithme", "Rouge Sang", "La Course", "Au-delà des Étoiles", "Le Sixième Sens du Chef", "Mauvaise Pioche", "Les Copains d'Abord", "Tout Schuss", "La Fête à Mamie", "Robo & Moi", "Le Petit Dragon", "Les Pingouins de l'Espace", "Plume et le Grand Arbre", "Planète Océan", "Les Secrets du Cerveau", "Terres Sauvages", "Le Mystère du Lac", "Les Gardiens", "Fréquence", "Le Témoin", "Agents Doubles", "Le Casse du Siècle", "Nuit Polaire", "Dernier Appel", "La Brigade", "Cold Case Genève", "Les Infiltrés du Rhône", "Le Quai", "Instinct", "Le Collège", "Station 7", "Les Héritiers", "Bureau des Secrets", "La Vallée", "Les Chroniques d'Ys", "Galaxie Express", "Les Explorateurs", "Mondes Engloutis", "Les Grands Fauves", "Neon City", "La Maison du Bout", "Racines", "Le Labyrinthe de Verre", "Les Survivants", "Coup de Foudre à Lausanne", "Mission Abysses", "La Montagne Blanche", "Le Vieux Port", "Sans Retour"]
let tIdx = 0
const title = () => TITLES[tIdx++ % TITLES.length]

const movies = []
let vid = 5000
for (const cat of movieCats) {
  const adult = /adult/i.test(cat.category_name)
  const count = adult ? 2 : int(9, 14)
  for (let i = 0; i < count; i++) {
    vid++
    const name = adult ? `Contenu adulte ${i + 1}` : title()
    const year = int(1995, 2026)
    movies.push({
      num: movies.length + 1, name: `${name} (${year})`, title: name, year: String(year), stream_type: 'movie', stream_id: vid,
      stream_icon: `${BASE}/img/poster/${vid}.svg?t=${encodeURIComponent(name)}`,
      rating: (int(50, 89) / 10).toFixed(1), rating_5based: 0, added: String(now - int(0, 700) * 86400),
      category_id: cat.category_id, container_extension: pick(['mkv', 'mp4', 'mkv']), custom_sid: '', direct_source: '',
      _plot: pick(plots), _genre: cat.category_name === 'Nouveautés' ? pick(['Action', 'Drame', 'Comédie']) : cat.category_name,
      _cast: [person(), person(), person(), person()].join(', '), _director: person(), _duration: int(84, 168),
    })
  }
}

const seriesCats = ['Séries Françaises', 'Séries US', 'Policier', 'Animation', 'Docu-séries']
  .map((n, i) => ({ category_id: String(30 + i), category_name: n, parent_id: 0 }))
const series = []
const episodes = {}
let serid = 800, epid = 90000
for (const cat of seriesCats) {
  for (let i = 0, n = int(5, 8); i < n; i++) {
    serid++
    const name = title()
    const seasons = int(1, 4)
    const eps = {}
    for (let s = 1; s <= seasons; s++) {
      eps[s] = []
      for (let e = 1, ne = int(6, 10); e <= ne; e++) {
        epid++
        eps[s].push({
          id: String(epid), episode_num: e, title: `${name} - S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')} - ${pick(['Le commencement', 'Point de non-retour', 'Les masques tombent', 'Sous la surface', 'La traque', 'Héritage', 'Face à face', 'Le grand saut', 'Révélations', 'Fin de partie'])}`,
          container_extension: 'mkv', custom_sid: '', added: String(now - int(0, 300) * 86400), season: s, direct_source: '',
          info: { movie_image: `${BASE}/img/still/${epid}.svg?t=${encodeURIComponent(`Épisode ${e}`)}`, plot: pick(plots), duration_secs: int(38, 58) * 60, duration: '', rating: (int(60, 92) / 10).toFixed(1), releasedate: `${2015 + s}-0${int(1, 9)}-1${int(0, 9)}` },
        })
      }
    }
    episodes[serid] = eps
    const year = int(2012, 2026)
    series.push({
      num: series.length + 1, name: `${name} (${year})`, title: name, year: String(year), series_id: serid,
      cover: `${BASE}/img/poster/s${serid}.svg?t=${encodeURIComponent(name)}`, plot: pick(plots), cast: [person(), person(), person()].join(', '),
      director: person(), genre: cat.category_name.replace('Séries ', ''), releaseDate: `${year}-03-01`, last_modified: String(now - int(0, 200) * 86400),
      rating: (int(60, 92) / 10).toFixed(1), rating_5based: 0, backdrop_path: [`${BASE}/img/backdrop/s${serid}.svg?t=${encodeURIComponent(name)}`],
      youtube_trailer: '', episode_run_time: '45', category_id: cat.category_id,
    })
  }
}

// comme un vrai abonnement : des milliers de films et de séries (les grilles ne doivent dessiner que les
// affiches visibles). Anciens et sans note : ils n'apparaissent ni dans les nouveautés ni dans les mieux notés.
const ARCHIVES = Number(process.env.MOCK_ARCHIVES ?? 3000)
movieCats.push({ category_id: '19', category_name: 'Archives', parent_id: 0 })
seriesCats.push({ category_id: '39', category_name: 'Feuilletons', parent_id: 0 })
for (let i = 1; i <= ARCHIVES; i++) {
  vid++
  const name = `Archive ${String(i).padStart(4, '0')}`
  const year = 1950 + (i % 45)
  movies.push({
    num: movies.length + 1, name: `${name} (${year})`, title: name, year: String(year), stream_type: 'movie', stream_id: vid,
    stream_icon: `${BASE}/img/poster/${vid}.svg?t=${encodeURIComponent(name)}`, rating: '', rating_5based: 0,
    added: String(now - (800 + i) * 86400), category_id: '19', container_extension: 'mp4', custom_sid: '', direct_source: '',
    _plot: plots[i % plots.length], _genre: 'Archives', _cast: 'Léa Martin, Hugo Blanc', _director: 'Noah Perrin', _duration: 90,
  })
}
for (let i = 1; i <= Math.round(ARCHIVES / 2); i++) {
  serid++
  const name = `Feuilleton ${String(i).padStart(4, '0')}`
  const year = 1970 + (i % 40)
  episodes[serid] = { 1: [1, 2, 3].map((e) => ({ id: String(++epid), episode_num: e, title: `${name} - S01E0${e}`, container_extension: 'mkv', custom_sid: '', added: String(now - 900 * 86400), season: 1, direct_source: '', info: { movie_image: '', plot: '', duration_secs: 2700, duration: '', rating: '', releasedate: `${year}-01-01` } })) }
  series.push({
    num: series.length + 1, name: `${name} (${year})`, title: name, year: String(year), series_id: serid,
    cover: `${BASE}/img/poster/s${serid}.svg?t=${encodeURIComponent(name)}`, plot: '', cast: '', director: '', genre: 'Feuilleton',
    releaseDate: `${year}-03-01`, last_modified: String(now - (900 + i) * 86400), rating: '', rating_5based: 0, backdrop_path: [],
    youtube_trailer: '', episode_run_time: '45', category_id: '39',
  })
}

// catégories préfixées par leur langue, comme chez beaucoup de fournisseurs (« |IT| … », « |EN| … ») :
// Coco IPTV les range sous des boutons de langue et affiche leur nom sans le préfixe
for (const [id, cat, names] of [['20', '|IT| COMMEDIA | FAMIGLIA', ['Il Ritorno', 'La Gita']], ['21', '|EN| COMEDY', ['The Picnic', 'Summer Camp']]]) {
  movieCats.push({ category_id: id, category_name: cat, parent_id: 0 })
  for (const name of names) {
    vid++
    movies.push({
      num: movies.length + 1, name: `${name} (2001)`, title: name, year: '2001', stream_type: 'movie', stream_id: vid,
      stream_icon: `${BASE}/img/poster/${vid}.svg?t=${encodeURIComponent(name)}`, rating: '', rating_5based: 0,
      added: String(now - 2000 * 86400), category_id: id, container_extension: 'mp4', custom_sid: '', direct_source: '',
      _plot: plots[0], _genre: 'Comédie', _cast: 'Léa Martin, Hugo Blanc', _director: 'Noah Perrin', _duration: 90,
    })
  }
}

// ---------- EPG ----------
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64')
function epgFor(streamId, limit) {
  const slot = 3600
  let t = Math.floor(Date.now() / 1000 / slot) * slot - slot
  const out = []
  for (let i = 0; i < limit; i++) {
    const len = slot * (1 + (hash(`${streamId}${i}`) % 2))
    const ti = showTitles[(hash(String(streamId)) + Math.floor(t / 3600) * 7) % showTitles.length]
    const start = t, stop = t + len
    const f = (x) => new Date(x * 1000).toISOString().replace('T', ' ').slice(0, 19)
    out.push({ id: String(i), epg_id: '', title: b64(ti), lang: 'fr', start: f(start), end: f(stop), description: b64(`${ti} : ${pick(plots)}`), channel_id: `ch${streamId}`, start_timestamp: String(start), stop_timestamp: String(stop) })
    t = stop
  }
  return out.filter((p) => Number(p.stop_timestamp) > Date.now() / 1000)
}

// ---------- serveur HTTP ----------
function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' })
  res.end(typeof body === 'string' ? body : JSON.stringify(body))
}
const strip = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_')))

// ---------- faux TMDB (acteurs, réalisateurs, studios des titres de démo) ----------
// Une moitié des films porte un identifiant TMDB (champ « tmdb »), l'autre se retrouve par titre + année.
for (const m of movies) { if (m.stream_id % 2 === 0) m.tmdb = String(100000 + m.stream_id) }
const STUDIOS = ['Coco Studios', 'Lac Léman Films', 'Pixel Lune Animation', 'Alpenglow Pictures']
  .map((name, i) => ({ id: 900 + i, name, logo_path: null, origin_country: ['CH', 'FR', 'FR', 'US'][i] }))
const studioOf = (t) => STUDIOS[hash(t) % STUDIOS.length]
// comme « A24 » sur TMDB : une société homonyme sans aucun titre, renvoyée avant le vrai studio
const STUDIOS_EMPTY = [{ id: 950, name: 'Coco Studios', logo_path: null, origin_country: 'GB' }]
// genres TMDB (identifiants des films) → genre des titres de démo
const GENRES = { 28: 'Action', 35: 'Comédie', 18: 'Drame', 27: 'Horreur', 878: 'Science-Fiction', 16: 'Animation', 53: 'Thriller' }
const people = new Map()
const personOf = (name) => {
  if (!people.has(name)) people.set(name, { id: 5000 + people.size, name, profile_path: null, cast: [], crew: [] })
  return people.get(name)
}
// quelques films ont un titre original anglais, comme sur TMDB (« The Witness » trouve « Le Témoin »)
const ORIGINAL = { 'Le Témoin': 'The Witness', "L'Héritière": 'The Heiress', 'Le Phare': 'The Lighthouse' }
const tmdbMovie = (m) => ({ id: 100000 + m.stream_id, media_type: 'movie', title: m.title, original_title: ORIGINAL[m.title] || m.title, release_date: `${m.year}-05-12` })
const tmdbTv = (s) => ({ id: 200000 + s.series_id, media_type: 'tv', name: s.title, original_name: s.title, first_air_date: s.releaseDate })
for (const m of movies) {
  if (/adulte/i.test(m.title)) continue
  for (const n of m._cast.split(', ')) personOf(n).cast.push({ ...tmdbMovie(m), character: 'Rôle principal' })
  personOf(m._director).crew.push({ ...tmdbMovie(m), job: 'Director' })
}
for (const s of series) {
  for (const n of s.cast.split(', ')) personOf(n).cast.push({ ...tmdbTv(s), character: 'Personnage' })
  personOf(s.director).crew.push({ ...tmdbTv(s), job: 'Creator' })
}
// un film que le catalogue n'a pas : il ne doit pas apparaître dans les résultats
personOf('Léa Martin').cast.push({ id: 999999, media_type: 'movie', title: 'Film absent du catalogue', original_title: 'Missing', release_date: '2020-01-01', character: 'Elle-même' })
const SAGA = movies.filter((m) => m.category_id === '11').slice(0, 3) // trois films d'action forment une saga
const ABSENT = { id: 999999, media_type: 'movie', title: 'Film absent du catalogue', original_title: 'Missing', release_date: '2020-01-01' }
const fold = (x) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

function tmdb(p, q, res) {
  const key = q.get('api_key')
  if (key === '0'.repeat(32)) return send(res, 401, { status_message: 'Invalid API key' })
  const parts = p.split('/').filter(Boolean) // ['3', ...]
  const query = fold(q.get('query') || '')
  if (p === '/3/configuration') return send(res, 200, { images: {} })
  if (p === '/3/search/person') {
    const results = [...people.values()].filter((x) => fold(x.name).includes(query)).slice(0, 20)
      .map((x) => ({ id: x.id, name: x.name, profile_path: null, known_for_department: x.cast.length ? 'Acting' : 'Directing', known_for: x.cast.slice(0, 3) }))
    return send(res, 200, { page: 1, total_pages: 1, results })
  }
  if (parts[1] === 'person') {
    const x = [...people.values()].find((v) => String(v.id) === parts[2])
    if (!x) return send(res, 404, { status_message: 'not found' })
    if (parts[3] === 'combined_credits') return send(res, 200, { cast: x.cast, crew: x.crew })
    return send(res, 200, { id: x.id, name: x.name, profile_path: null, known_for_department: x.cast.length ? 'Acting' : 'Directing' })
  }
  // fiches : recherche par titre, détails (casting, vidéos, similaires, saga), collections
  if (p === '/3/search/movie' || p === '/3/search/tv') {
    const isMovie = p.endsWith('movie')
    const list = isMovie ? movies.filter((m) => !/adulte/i.test(m.title)).map((m) => ({ src: m, w: tmdbMovie(m) })) : series.map((x) => ({ src: x, w: tmdbTv(x) }))
    const y = q.get('primary_release_year') || q.get('first_air_date_year')
    // comme TMDB : recherche approximative (le titre contient la requête)
    const results = list.filter(({ w }) => fold(w.title || w.name).includes(query) && (!y || (w.release_date || w.first_air_date).startsWith(y))).map(({ w }) => ({ ...w, poster_path: null, backdrop_path: null }))
    return send(res, 200, { page: 1, total_pages: 1, results })
  }
  // recherche de films et séries dans toutes les langues (titre traduit ou original)
  if (p === '/3/search/multi') {
    const list = [...movies.filter((m) => !/adulte/i.test(m.title)).map(tmdbMovie), ...series.map(tmdbTv), ABSENT]
    const results = list.filter((w) => [w.title, w.name, w.original_title, w.original_name].some((x) => x && fold(x).includes(query))).slice(0, 20)
    return send(res, 200, { page: 1, total_pages: 1, results })
  }
  // film connu de TMDB mais absent du catalogue : ses titres proches, eux, y sont
  if (p === `/3/movie/${ABSENT.id}`) {
    return send(res, 200, { ...ABSENT, overview: '', genres: [], credits: { cast: [], crew: [] }, videos: { results: [] },
      recommendations: { results: SAGA.map(tmdbMovie) }, similar: { results: [] } })
  }
  if (parts[1] === 'movie' || parts[1] === 'tv') {
    const isMovie = parts[1] === 'movie'
    const src = isMovie ? movies.find((m) => 100000 + m.stream_id === Number(parts[2])) : series.find((x) => 200000 + x.series_id === Number(parts[2]))
    if (!src) return send(res, 404, { status_message: 'not found' })
    const castNames = (isMovie ? src._cast : src.cast).split(', ')
    const studio = studioOf(src.title)
    const pool = isMovie ? movies.filter((m) => m !== src && !/adulte/i.test(m.title)) : series.filter((x) => x !== src)
    const recos = pool.filter((x) => studioOf(x.title) === studio).slice(0, 8).map(isMovie ? tmdbMovie : tmdbTv)
    const similar = pool.filter((x) => x.category_id === src.category_id).slice(0, 8).map(isMovie ? tmdbMovie : tmdbTv)
    const saga = isMovie && SAGA.includes(src) ? { id: 7001, name: 'Saga Coco Action', poster_path: null, backdrop_path: null } : null
    return send(res, 200, {
      id: Number(parts[2]), title: src.title, name: src.title, overview: (isMovie ? src._plot : src.plot) + ' (fiche TMDB)', tagline: 'Une histoire hors du commun.',
      poster_path: null, backdrop_path: null, release_date: isMovie ? `${src.year}-05-12` : undefined, first_air_date: isMovie ? undefined : src.releaseDate,
      runtime: isMovie ? src._duration : undefined, episode_run_time: isMovie ? undefined : [45], genres: [{ id: 1, name: isMovie ? src._genre : src.genre }],
      vote_average: 7.4, belongs_to_collection: saga,
      created_by: isMovie ? undefined : [{ id: personOf(src.director).id, name: src.director }],
      credits: { cast: castNames.map((n, i) => ({ id: personOf(n).id, name: n, character: ['Alex', 'Sam', 'Jo', 'Max'][i % 4], profile_path: null })), crew: isMovie ? [{ id: personOf(src._director).id, name: src._director, job: 'Director' }] : [] },
      videos: { results: [{ site: 'YouTube', key: 'NovaTrailer01', type: 'Trailer', iso_639_1: 'fr' }] },
      recommendations: { results: recos }, similar: { results: similar },
    })
  }
  if (parts[1] === 'collection') {
    if (parts[2] !== '7001') return send(res, 404, { status_message: 'not found' })
    return send(res, 200, { id: 7001, name: 'Saga Coco Action', overview: '', backdrop_path: null, parts: [...SAGA.map(tmdbMovie), { id: 999998, title: 'Épisode absent du catalogue', release_date: '2030-01-01' }] })
  }
  if (p === '/3/search/company') return send(res, 200, { page: 1, total_pages: 1, results: [...STUDIOS_EMPTY, ...STUDIOS].filter((c) => fold(c.name).includes(query)) })
  if (parts[1] === 'company') {
    const c = STUDIOS.find((v) => String(v.id) === parts[2])
    return c ? send(res, 200, c) : send(res, 404, { status_message: 'not found' })
  }
  if (p === '/3/discover/movie' || p === '/3/discover/tv') {
    const isMovie = p.endsWith('movie')
    // par genre (« comédie », « horreur »…) : une seule page dans le faux serveur
    if (q.get('with_genres')) {
      const name = GENRES[q.get('with_genres')]
      const results = Number(q.get('page') || 1) > 1 || !name ? [] : isMovie
        ? movies.filter((m) => !/adulte/i.test(m.title) && m._genre === name).slice(0, 20).map(tmdbMovie)
        : series.filter((s) => s.genre === name).slice(0, 20).map(tmdbTv)
      return send(res, 200, { page: 1, total_pages: 1, total_results: results.length, results })
    }
    const c = STUDIOS.find((v) => String(v.id) === q.get('with_companies'))
    const results = !c ? [] : isMovie
      ? movies.filter((m) => !/adulte/i.test(m.title) && studioOf(m.title) === c).map(tmdbMovie)
      : series.filter((s) => studioOf(s.title) === c).map(tmdbTv)
    return send(res, 200, { page: 1, total_pages: 1, total_results: results.length, results })
  }
  send(res, 404, { status_message: 'not found' })
}

http.createServer((req, res) => {
  const url = new URL(req.url, BASE)
  const q = url.searchParams
  // mesures (MOCK_LOG=1) : heure de chaque demande, pour savoir quand l'app affiche les affiches
  if (process.env.MOCK_LOG) console.log(`${Date.now()} ${url.pathname}${q.get('action') ? ' ' + q.get('action') : ''}`)
  setTimeout(() => handle(url, q, res), 120 + Math.random() * 200) // latence réaliste
}).listen(PORT, () => console.log(`Faux serveur Xtream : ${BASE}  (identifiant/mot de passe au choix)`))

// serveur coupé, pour les tests : /__down le coupe, /__refuse refuse le compte, /__up remet tout en marche
// (images et TMDB restent disponibles)
let down = false
let refuse = false

// Faux Wikidata (recherche sans compte) : comprend seulement les deux requêtes de src/lib/wikidata.ts
const wikiRow = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, { value: String(v) }]))
const wikiWork = (w, k, n) => wikiRow({ i: `http://www.wikidata.org/entity/Q${w.id}`, k, n, name: w.title || w.name, orig: w.original_title || w.original_name,
  y: (w.release_date || w.first_air_date).slice(0, 4), [w.media_type === 'movie' ? 'tm' : 'tt']: w.id, aka: w.original_title || w.original_name })
function wikidata(query, res) {
  const reply = (bindings) => send(res, 200, { results: { bindings } })
  const words = /mwapi:srsearch "([^"]*?) haswbstatement:/.exec(query)?.[1]
  const all = [...movies.filter((m) => !/adulte/i.test(m.title)).map(tmdbMovie), ...series.map(tmdbTv)]
  if (words !== undefined) {
    const has = (...names) => names.some((x) => x && words.split(' ').every((w) => fold(x).includes(w)))
    return reply([
      ...all.filter((w) => has(w.title, w.name, w.original_title)).slice(0, 20).map((w, n) => wikiWork(w, 't', n)),
      ...[...people.values()].filter((x) => has(x.name)).slice(0, 6).map((x, n) => wikiRow({ i: `http://www.wikidata.org/entity/Q${x.id}`, k: 'p', n, name: x.name, d: 'artiste de cinéma' })),
      ...STUDIOS.filter((c) => has(c.name)).map((c, n) => wikiRow({ i: `http://www.wikidata.org/entity/Q${c.id}`, k: 'c', n, name: c.name, d: 'studio de cinéma' })),
    ])
  }
  const id = Number(/BIND\(wd:Q(\d+) AS/.exec(query)?.[1])
  const self = (x) => wikiRow({ i: `http://www.wikidata.org/entity/Q${id}`, k: 'self', n: 0, name: x.name, d: 'artiste de cinéma' })
  const person = [...people.values()].find((x) => x.id === id)
  if (person) return reply([self(person), ...person.cast.map((w, n) => wikiWork(w, 'cast', n - 900)), ...person.crew.map((w, n) => wikiWork(w, 'director', n - 900))])
  const studio = STUDIOS.find((c) => c.id === id)
  if (studio) return reply([self(studio), ...all.filter((w) => studioOf(w.title || w.name) === studio).map((w, n) => wikiWork(w, 'work', n - 900))])
  reply([])
}
function handle(url, q, res) {
  const p = url.pathname
  if (p === '/__down' || p === '/__up' || p === '/__refuse') { down = p === '/__down'; refuse = p === '/__refuse'; return send(res, 200, { down, refuse }) }
  if (down && (p === '/player_api.php' || /^\/(live|movie|series)\//.test(p))) { res.writeHead(503, { 'Access-Control-Allow-Origin': '*' }); return res.end() }
  if (p.startsWith('/img/')) {
    const [, , kind, file] = p.split('/')
    const id = file.replace('.svg', '')
    const t = q.get('t') || id
    const svg = kind === 'logo' ? logo(live.find((c) => String(c.stream_id) === id)?.name || id)
      : kind === 'backdrop' ? poster(t, 1280, 720, 'COCO ORIGINAL')
      : kind === 'still' ? poster(`${t} ${id}`, 640, 360)
      : poster(t, 400, 600, 'COCO FILMS')
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=86400' })
    return res.end(svg)
  }
  if (p.startsWith('/3/')) return tmdb(p, q, res)
  if (p === '/sparql') return wikidata(q.get('query') || '', res)
  if (/^\/(live|movie|series)\//.test(p)) { res.writeHead(302, { Location: STREAM }); return res.end() }
  if (p === '/player_api.php') {
    if (q.get('password') === 'wrong' || refuse) return send(res, 200, { user_info: { auth: 0 } })
    const action = q.get('action')
    const cat = q.get('category_id')
    const byCat = (list) => (cat ? list.filter((x) => x.category_id === cat) : list)
    switch (action) {
      case null: case undefined:
        return send(res, 200, {
          user_info: { username: q.get('username'), password: q.get('password'), message: 'Bienvenue sur le serveur de démo', auth: 1, status: 'Active', exp_date: String(now + 92 * 86400), is_trial: '0', active_cons: '0', created_at: String(now - 200 * 86400), max_connections: '2', allowed_output_formats: ['m3u8', 'ts'] },
          server_info: { url: 'localhost', port: String(PORT), https_port: '', server_protocol: 'http', rtmp_port: '', timezone: 'Europe/Zurich', timestamp_now: Math.floor(Date.now() / 1000), time_now: new Date().toISOString() },
        })
      case 'get_live_categories': return send(res, 200, liveCats)
      case 'get_vod_categories': return send(res, 200, movieCats)
      case 'get_series_categories': return send(res, 200, seriesCats)
      case 'get_live_streams': return send(res, 200, byCat(live))
      case 'get_vod_streams': return send(res, 200, byCat(movies).map(strip))
      case 'get_series': return send(res, 200, byCat(series))
      case 'get_vod_info': {
        const m = movies.find((x) => String(x.stream_id) === q.get('vod_id'))
        if (!m) return send(res, 200, [])
        return send(res, 200, {
          info: { movie_image: m.stream_icon, cover_big: m.stream_icon, backdrop_path: [`${BASE}/img/backdrop/${m.stream_id}.svg?t=${encodeURIComponent(m.title)}`], plot: m._plot, cast: m._cast, director: m._director, genre: m._genre, releasedate: `${m.year}-05-12`, duration_secs: m._duration * 60, duration: `0${Math.floor(m._duration / 60)}:${String(m._duration % 60).padStart(2, '0')}:00`, rating: m.rating, youtube_trailer: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', tmdb_id: '', name: m.title, country: 'France' },
          movie_data: { stream_id: m.stream_id, name: m.name, added: m.added, category_id: m.category_id, container_extension: m.container_extension },
        })
      }
      case 'get_series_info': {
        const s = series.find((x) => String(x.series_id) === q.get('series_id'))
        if (!s) return send(res, 200, [])
        const eps = episodes[s.series_id]
        return send(res, 200, {
          seasons: Object.keys(eps).map((n) => ({ season_number: Number(n), name: `Saison ${n}`, episode_count: eps[n].length, cover: s.cover, overview: '', air_date: `${2015 + Number(n)}-01-01` })),
          info: s, episodes: eps,
        })
      }
      case 'get_short_epg': return send(res, 200, { epg_listings: epgFor(q.get('stream_id'), Number(q.get('limit') || 6) + 1) })
      default: return send(res, 200, [])
    }
  }
  send(res, 404, { error: 'introuvable (le faux serveur ne diffuse pas de vidéo)' })
}
