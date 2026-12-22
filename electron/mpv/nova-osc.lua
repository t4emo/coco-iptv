-- Coco IPTV — commandes de lecture, dessinées par mpv. Même disposition que sur iPad et Android :
-- titre en haut à gauche ; audio / sous-titres, son puis fermer en haut à droite ; -10 s, lecture, +10 s au
-- centre ; « Épisode suivant » en bas à droite (il se remplit pendant les 20 dernières secondes, puis l'épisode
-- suivant démarre) ; barre de progression dessous.
-- Ce script est livré avec l'application (aucun script n'est chargé depuis le flux).
-- Options (--script-opts-append) : nova-subtitle=…, nova-live=yes|no, nova-next=yes|no, nova-autonext=yes|no,
-- nova-lang=fr|en (langue de l'interface), nova-screens=x:y:l:h;… (écrans, pixels réels), nova-screen=n (écran de départ),
-- nova-embed=yes|no (vidéo dans la fenêtre de Coco IPTV : plein écran et changement d'écran faits par l'application)

local options = require 'mp.options'
local render

local opts = { subtitle = '', live = 'no', next = 'no', autonext = 'yes', lang = 'fr', screens = '', screen = '1', embed = 'no' }
-- relues quand l'application envoie l'épisode suivant dans ce même lecteur
options.read_options(opts, 'nova', function() if render then render() end end)

local FONT = 'Inter'
local HIDE_AFTER = 4     -- secondes d'inactivité avant de masquer les commandes (comme sur iPad et Android)
local FADE = 0.18        -- durée du fondu (s)
local NEXT_FILL = 20     -- « Épisode suivant » se remplit pendant les dernières secondes de l'épisode

local overlay = mp.create_osd_overlay('ass-events')
-- les grands dégradés flous coûtent cher à dessiner : ils ont leur propre couche, sous les commandes,
-- qui n'est recalculée que pendant les fondus (pas à chaque mouvement de souris)
local backdrop = mp.create_osd_overlay('ass-events')
backdrop.z = -1
overlay.z = 0
local backdrop_key = ''

local S = {
  w = 0, h = 0, u = 1,
  mx = -1, my = -1, inside = false,
  alpha = 0, target = 0, last = 0,
  menu = false, drag = false, drag_frac = 0, press = nil,
  hits = {}, hover = nil,
  bar_x = 0, bar_w = 1,
  flash = nil, flash_until = 0,
  -- ±10 s rapprochés : compteur « +10, +20, +30… » au-dessus du bouton (voir seek_rel)
  seek_count = 0, seek_until = 0,
  buffering = false, spin = 0, empty = false,
  scroll = { list = 0 }, cols = {},
  vdrag = false, vol_x = 0, vol_w = 1,
  idle = false,
}
local seek_rel -- ±10 s avec compteur, défini plus bas (il a besoin du rafraîchissement)

-- ------------------------------------------------------------------ outils
local function r(x) return math.floor(x + 0.5) end
local function clamp(x, a, b) return math.max(a, math.min(b, x)) end

local function col(hex) return '&H' .. hex:sub(5, 6) .. hex:sub(3, 4) .. hex:sub(1, 2) .. '&' end
local function alpha(op) return string.format('&H%02X&', 255 - r(255 * clamp(op, 0, 1))) end

local function esc(s)
  return (s:gsub('\\', '\\\239\187\191'):gsub('{', '\\{'):gsub('}', '\\}'):gsub('[\r\n]', ' '))
end

local function trunc(s, n)
  local out, count = {}, 0
  for ch in s:gmatch('[%z\1-\127\194-\244][\128-\191]*') do
    count = count + 1
    if count > n then return table.concat(out) .. '…' end
    out[#out + 1] = ch
  end
  return s
end

local function fmt(t)
  t = math.max(0, math.floor(t or 0))
  local h, m, s = math.floor(t / 3600), math.floor(t % 3600 / 60), t % 60
  if h > 0 then return string.format('%d:%02d:%02d', h, m, s) end
  return string.format('%d:%02d', m, s)
end

-- ------------------------------------------------------------------ dessin ASS
local out = {}
local function add(s) out[#out + 1] = s end

-- \p3 : coordonnées multipliées par 4 pour une précision au quart de pixel
local function pt(x, y) return r(x * 4) .. ' ' .. r(y * 4) end

local function poly(pts)
  local s = { 'm ' .. pt(pts[1][1], pts[1][2]) }
  for i = 2, #pts do s[#s + 1] = 'l ' .. pt(pts[i][1], pts[i][2]) end
  return table.concat(s, ' ')
end

local function rrect(x, y, w, h, rad)
  rad = math.min(rad, w / 2, h / 2)
  local k = 0.5523 * rad
  return table.concat({
    'm', pt(x + rad, y), 'l', pt(x + w - rad, y),
    'b', pt(x + w - rad + k, y), pt(x + w, y + rad - k), pt(x + w, y + rad),
    'l', pt(x + w, y + h - rad),
    'b', pt(x + w, y + h - rad + k), pt(x + w - rad + k, y + h), pt(x + w - rad, y + h),
    'l', pt(x + rad, y + h),
    'b', pt(x + rad - k, y + h), pt(x, y + h - rad + k), pt(x, y + h - rad),
    'l', pt(x, y + rad),
    'b', pt(x, y + rad - k), pt(x + rad - k, y), pt(x + rad, y),
  }, ' ')
end

local function circle(cx, cy, rad) return rrect(cx - rad, cy - rad, 2 * rad, 2 * rad, rad) end

local function shape(path, fill, op, extra)
  add('{\\an7\\pos(0,0)\\bord0\\shad0\\1c' .. col(fill) .. '\\1a' .. alpha(op) .. (extra or '') .. '\\p3}' .. path .. '{\\p0}')
end

local function text(x, y, an, size, weight, str, op, color)
  add(string.format('{\\an%d\\pos(%d,%d)\\fn%s\\b%d\\fs%d\\bord0\\shad0\\q2\\1c%s\\1a%s}%s',
    an, r(x), r(y), FONT, weight, r(size), col(color or 'FFFFFF'), alpha(op), esc(str)))
end

-- polyligne épaisse (jointures en onglet) : chevrons, coche…
local function seg_normal(p, q)
  local dx, dy = q[1] - p[1], q[2] - p[2]
  local l = math.sqrt(dx * dx + dy * dy)
  return -dy / l, dx / l
end
local function stroke(pts, th)
  local L, R, n = {}, {}, #pts
  for k = 1, n do
    local nx, ny
    if k == 1 then nx, ny = seg_normal(pts[1], pts[2])
    elseif k == n then nx, ny = seg_normal(pts[n - 1], pts[n])
    else
      local ax, ay = seg_normal(pts[k - 1], pts[k])
      local bx, by = seg_normal(pts[k], pts[k + 1])
      local mx, my = ax + bx, ay + by
      local ml = math.sqrt(mx * mx + my * my)
      mx, my = mx / ml, my / ml
      local d = mx * ax + my * ay
      nx, ny = mx / d, my / d
    end
    L[k] = { pts[k][1] + nx * th / 2, pts[k][2] + ny * th / 2 }
    R[k] = { pts[k][1] - nx * th / 2, pts[k][2] - ny * th / 2 }
  end
  local p = {}
  for k = 1, n do p[#p + 1] = L[k] end
  for k = n, 1, -1 do p[#p + 1] = R[k] end
  return poly(p)
end

local function arc(cx, cy, rad, a0, a1, steps)
  local pts = {}
  for i = 0, steps do
    local t = math.rad(a0 + (a1 - a0) * i / steps)
    pts[#pts + 1] = { cx + rad * math.cos(t), cy + rad * math.sin(t) }
  end
  return pts
end
local function ring(cx, cy, rad, th, a0, a1, mirror)
  local o, i = arc(cx, cy, rad + th / 2, a0, a1, 36), arc(cx, cy, rad - th / 2, a0, a1, 36)
  local p = {}
  for k = 1, #o do p[#p + 1] = o[k] end
  for k = #i, 1, -1 do p[#p + 1] = i[k] end
  if mirror then for k = 1, #p do p[k] = { 2 * cx - p[k][1], p[k][2] } end end
  return p
end

-- ------------------------------------------------------------------ icônes
local function icon_play(cx, cy, s, op)
  shape(poly({ { cx - s * 0.32, cy - s * 0.5 }, { cx + s * 0.52, cy }, { cx - s * 0.32, cy + s * 0.5 } }), 'FFFFFF', op)
end

local function icon_pause(cx, cy, s, op)
  local bw = s * 0.26
  shape(rrect(cx - s * 0.36, cy - s * 0.5, bw, s, bw * 0.3), 'FFFFFF', op)
  shape(rrect(cx + s * 0.36 - bw, cy - s * 0.5, bw, s, bw * 0.3), 'FFFFFF', op)
end

-- flèche circulaire « 10 s » : dir = 1 avance, -1 recul (symétrique)
local function icon_skip(cx, cy, rad, dir, op)
  local th = rad * 0.14
  local a0, a1 = -25, 272
  shape(poly(ring(cx, cy, rad, th, a0, a1, dir < 0)), 'FFFFFF', op)
  local t = math.rad(a1)
  local px, py = cx + rad * math.cos(t), cy + rad * math.sin(t)
  local tx, ty = -math.sin(t), math.cos(t)
  local nx, ny = math.cos(t), math.sin(t)
  local hs = rad * 0.34
  local head = { { px + nx * hs, py + ny * hs }, { px + tx * hs * 1.15, py + ty * hs * 1.15 }, { px - nx * hs, py - ny * hs } }
  if dir < 0 then for k = 1, 3 do head[k] = { 2 * cx - head[k][1], head[k][2] } end end
  shape(poly(head), 'FFFFFF', op)
  text(cx, cy + rad * 0.06, 5, rad * 0.68, 700, '10', op)
end

local function icon_bubble(cx, cy, s, op)
  local w, h = s * 1.3, s * 0.98
  local x, y = cx - w / 2, cy - h / 2 - s * 0.08
  shape(rrect(x, y, w, h, s * 0.22), 'FFFFFF', 0,
    string.format('\\bord%.2f\\3c&HFFFFFF&\\3a%s', s * 0.085, alpha(op)))
  shape(poly({ { x + w * 0.2, y + h - s * 0.02 }, { x + w * 0.2, y + h + s * 0.3 }, { x + w * 0.48, y + h - s * 0.02 } }), 'FFFFFF', op)
  shape(rrect(x + w * 0.2, y + h * 0.34, w * 0.6, s * 0.1, s * 0.05), 'FFFFFF', op)
  shape(rrect(x + w * 0.2, y + h * 0.58, w * 0.36, s * 0.1, s * 0.05), 'FFFFFF', op)
end

-- écran : un moniteur (contour) sur son pied
local function icon_screen(cx, cy, s, op)
  local w, h = s * 1.3, s * 0.86
  local x, y = cx - w / 2, cy - h / 2 - s * 0.14
  shape(rrect(x, y, w, h, s * 0.12), 'FFFFFF', 0,
    string.format('\\bord%.2f\\3c&HFFFFFF&\\3a%s', s * 0.085, alpha(op)))
  shape(rrect(cx - s * 0.06, y + h, s * 0.12, s * 0.2, 0), 'FFFFFF', op)
  shape(rrect(cx - s * 0.32, y + h + s * 0.2, s * 0.64, s * 0.1, s * 0.05), 'FFFFFF', op)
end

local function icon_check(x, y, s, op)
  shape(stroke({ { x, y + s * 0.05 }, { x + s * 0.36, y + s * 0.4 }, { x + s, y - s * 0.38 } }, s * 0.17), 'FFFFFF', op)
end

-- haut-parleur : corps + pavillon, puis 0 à 2 ondes selon le volume, ou une croix si coupé
local function icon_speaker(cx, cy, s, level, muted, op)
  local x = cx - s * 0.55
  shape(rrect(x, cy - s * 0.2, s * 0.26, s * 0.4, s * 0.05), 'FFFFFF', op)
  shape(poly({ { x + s * 0.2, cy - s * 0.2 }, { x + s * 0.55, cy - s * 0.48 }, { x + s * 0.55, cy + s * 0.48 }, { x + s * 0.2, cy + s * 0.2 } }), 'FFFFFF', op)
  if muted then
    local ox = x + s * 0.85
    shape(stroke({ { ox - s * 0.17, cy - s * 0.17 }, { ox + s * 0.17, cy + s * 0.17 } }, s * 0.11), 'FFFFFF', op)
    shape(stroke({ { ox - s * 0.17, cy + s * 0.17 }, { ox + s * 0.17, cy - s * 0.17 } }, s * 0.11), 'FFFFFF', op)
    return
  end
  if level > 0 then shape(poly(ring(x + s * 0.5, cy, s * 0.24, s * 0.1, -50, 50, false)), 'FFFFFF', op) end
  if level > 0.5 then shape(poly(ring(x + s * 0.5, cy, s * 0.46, s * 0.1, -50, 50, false)), 'FFFFFF', op) end
end

-- « suivant » : triangle et barre (⏭), comme sur iPad et Android
local function icon_next(cx, cy, s, color, op)
  shape(poly({ { cx - s * 0.5, cy - s * 0.42 }, { cx + s * 0.18, cy }, { cx - s * 0.5, cy + s * 0.42 } }), color, op)
  shape(rrect(cx + s * 0.26, cy - s * 0.42, s * 0.18, s * 0.84, s * 0.04), color, op)
end

local function icon_close(cx, cy, s, op)
  shape(stroke({ { cx - s * 0.36, cy - s * 0.36 }, { cx + s * 0.36, cy + s * 0.36 } }, s * 0.14), 'FFFFFF', op)
  shape(stroke({ { cx - s * 0.36, cy + s * 0.36 }, { cx + s * 0.36, cy - s * 0.36 } }, s * 0.14), 'FFFFFF', op)
end

-- textes de l'interface, dans la langue de l'application (nova-lang) ; lang_xx : nom des langues des pistes
local T = {
  fr = {
    track = 'Piste', forced = 'forcés', subs_off = 'Désactivés', none = 'Aucune', no_track = 'Aucune piste',
    audio = 'Audio', subtitles = 'Sous-titres', audio_prefix = 'Audio : ', subs_prefix = 'Sous-titres : ',
    muted = 'Son coupé', unmuted = 'Son rétabli', volume = 'Volume : %d %%', live = 'EN DIRECT',
    audio_delay = 'Décalage du son', sleep = 'Minuterie de veille', sleep_off = 'Désactivée', sleep_in = 'Arrêt dans %d min',
    next = 'Épisode suivant', prev_channel = 'Chaîne précédente', screen = 'Écran %d',
    lang_fr = 'Français', lang_en = 'Anglais', lang_de = 'Allemand', lang_es = 'Espagnol', lang_it = 'Italien',
    lang_pt = 'Portugais', lang_nl = 'Néerlandais', lang_ar = 'Arabe', lang_tr = 'Turc', lang_ja = 'Japonais',
    lang_ru = 'Russe', lang_pl = 'Polonais', lang_zh = 'Chinois', lang_ko = 'Coréen', lang_sv = 'Suédois',
    lang_da = 'Danois', lang_no = 'Norvégien', lang_fi = 'Finnois', lang_el = 'Grec', lang_he = 'Hébreu',
    lang_hi = 'Hindi', lang_ro = 'Roumain', lang_hu = 'Hongrois', lang_cs = 'Tchèque',
  },
  en = {
    track = 'Track', forced = 'forced', subs_off = 'Off', none = 'None', no_track = 'No track',
    audio = 'Audio', subtitles = 'Subtitles', audio_prefix = 'Audio: ', subs_prefix = 'Subtitles: ',
    muted = 'Muted', unmuted = 'Sound on', volume = 'Volume: %d%%', live = 'LIVE',
    audio_delay = 'Audio delay', sleep = 'Sleep timer', sleep_off = 'Off', sleep_in = 'Stops in %d min',
    next = 'Next episode', prev_channel = 'Previous channel', screen = 'Screen %d',
    lang_fr = 'French', lang_en = 'English', lang_de = 'German', lang_es = 'Spanish', lang_it = 'Italian',
    lang_pt = 'Portuguese', lang_nl = 'Dutch', lang_ar = 'Arabic', lang_tr = 'Turkish', lang_ja = 'Japanese',
    lang_ru = 'Russian', lang_pl = 'Polish', lang_zh = 'Chinese', lang_ko = 'Korean', lang_sv = 'Swedish',
    lang_da = 'Danish', lang_no = 'Norwegian', lang_fi = 'Finnish', lang_el = 'Greek', lang_he = 'Hebrew',
    lang_hi = 'Hindi', lang_ro = 'Romanian', lang_hu = 'Hungarian', lang_cs = 'Czech',
  },
}
local function L(k) return (T[opts.lang] or T.fr)[k] or T.fr[k] end

-- ------------------------------------------------------------------ pistes
-- codes à 3 lettres → code à 2 lettres
local ISO3 = {
  fre = 'fr', fra = 'fr', eng = 'en', ger = 'de', deu = 'de', spa = 'es', ita = 'it', por = 'pt',
  dut = 'nl', nld = 'nl', ara = 'ar', tur = 'tr', jpn = 'ja', rus = 'ru', pol = 'pl', chi = 'zh', zho = 'zh',
  kor = 'ko', swe = 'sv', dan = 'da', nor = 'no', fin = 'fi', gre = 'el', ell = 'el', heb = 'he', hin = 'hi',
  rum = 'ro', ron = 'ro', hun = 'hu', cze = 'cs', ces = 'cs',
}
local function lang_name(code) return T.fr['lang_' .. (ISO3[code] or code)] and L('lang_' .. (ISO3[code] or code)) or nil end

local function track_label(t)
  local lang = (t.lang or ''):lower()
  local name = lang_name(lang) or (lang ~= '' and lang ~= 'und' and lang:upper()) or nil
  local title = (t.title and t.title ~= '') and t.title or nil
  local label = name or title or (L('track') .. ' ' .. t.id)
  if name and title and not title:lower():find(name:lower(), 1, true) then label = name .. ' · ' .. title end
  if t.type == 'audio' then
    local ch = t['demux-channel-count']
    if ch == 6 then label = label .. ' · 5.1' elseif ch == 8 then label = label .. ' · 7.1' end
  end
  if t.forced then label = label .. ' (' .. L('forced') .. ')' end
  return label
end

local function tracks(kind)
  local list = {}
  for _, t in ipairs(mp.get_property_native('track-list') or {}) do
    if t.type == kind then list[#list + 1] = t end
  end
  return list
end

local function current_label(kind)
  for _, t in ipairs(tracks(kind)) do if t.selected then return track_label(t) end end
  return kind == 'sub' and L('subs_off') or L('none')
end

-- ------------------------------------------------------------------ interactions
local function hit(id, x1, y1, x2, y2, fn)
  S.hits[#S.hits + 1] = { id = id, x1 = x1, y1 = y1, x2 = x2, y2 = y2, fn = fn }
end
local function hit_at(x, y)
  for i = #S.hits, 1, -1 do
    local h = S.hits[i]
    if x >= h.x1 and x <= h.x2 and y >= h.y1 and y <= h.y2 then return h end
  end
end

local function flash(msg)
  S.flash, S.flash_until = msg, mp.get_time() + 1.6
end

-- ------------------------------------------------------------------ écrans (plusieurs moniteurs)
-- écrans envoyés par Coco IPTV ; S.screen : numéro de celui où se trouve le lecteur
local function screens()
  local list = {}
  for x, y, w, h in (opts.screens or ''):gmatch('(-?%d+):(-?%d+):(%d+):(%d+)') do
    list[#list + 1] = { x = tonumber(x), y = tonumber(y), w = tonumber(w), h = tonumber(h) }
  end
  return list
end

-- plein écran : dans la fenêtre de Coco IPTV, c'est l'application qui le fait (mpv n'a pas de fenêtre à lui)
local function toggle_fullscreen()
  if opts.embed == 'yes' then mp.commandv('script-message', 'nova-fullscreen') else mp.command('cycle fullscreen') end
end

-- passe le lecteur sur l'écran suivant : on sort du plein écran, la fenêtre est posée au milieu de l'autre
-- écran (--geometry), puis on repasse en plein écran, qui se fait sur l'écran de la fenêtre
local function next_screen()
  local list = screens()
  if #list < 2 then return end
  local from = list[clamp(S.screen or tonumber(opts.screen) or 1, 1, #list)]
  S.screen = (S.screen or tonumber(opts.screen) or 1) % #list + 1
  local b = list[S.screen]
  if opts.embed == 'yes' then
    flash(string.format(L('screen'), S.screen))
    mp.commandv('script-message', 'nova-screen')
    return
  end
  local fs = mp.get_property_bool('fullscreen')
  -- pendant la lecture, mpv place la fenêtre par rapport à l'écran où elle se trouve (pas au bureau entier)
  local geometry = string.format('%dx%d+%d+%d', r(b.w / 2), r(b.h / 2), b.x - from.x + r(b.w / 4), b.y - from.y + r(b.h / 4))
  flash(string.format(L('screen'), S.screen))
  if not fs then mp.set_property('geometry', geometry); return end
  -- Windows applique chaque changement de fenêtre un peu plus tard : sans ces pauses, le plein écran
  -- revenait sur l'ancien écran
  mp.set_property_bool('fullscreen', false)
  mp.add_timeout(0.25, function()
    mp.set_property('geometry', geometry)
    mp.add_timeout(0.35, function() mp.set_property_bool('fullscreen', true) end)
  end)
end

local function is_live()
  local d = mp.get_property_number('duration')
  return opts.live == 'yes' or not d or d <= 0
end

local function frac_at(x) return clamp((x - S.bar_x) / S.bar_w, 0, 1) end

local function set_volume_at(x)
  S.vdrag_frac = clamp((x - S.vol_x) / S.vol_w, 0, 1)
  local v = r(S.vdrag_frac * 100)
  mp.set_property_number('volume', v)
  if v > 0 and mp.get_property_bool('mute') then mp.set_property_bool('mute', false) end
end

local function seek_frac(f, exact)
  mp.commandv('seek', tostring(f * 100), exact and 'absolute-percent+exact' or 'absolute-percent+keyframes')
end

-- « Épisode suivant » : nil sans épisode suivant ; sinon secondes restantes et remplissage (0 à 1)
-- direct : la pastille sert de « Chaîne précédente », affichée avec les commandes seulement
local function next_state()
  if opts.next ~= 'yes' or S.idle then return nil end
  if is_live() then return opts.live == 'yes' and math.huge or nil, 0 end
  local pos, dur = mp.get_property_number('time-pos'), mp.get_property_number('duration')
  if not pos or not dur or dur <= 0 then return math.huge, 0 end
  local left = dur - pos
  local fill = (opts.autonext == 'yes' and left <= NEXT_FILL) and clamp(1 - left / NEXT_FILL, 0, 1) or 0
  return left, fill
end

-- « Épisode suivant » : l'application est prévenue et envoie l'épisode dans ce même lecteur,
-- qui reste ouvert en attendant (pas de retour à la fiche)
-- un second appui pendant le chargement de l'épisode suivant est ignoré (il en sauterait un)
local nexting = false
local function go_next()
  if opts.next ~= 'yes' or S.idle or nexting then return end
  nexting = true
  mp.commandv('script-message', 'nova-next')
  mp.command('stop')
end

-- minuterie de veille : heure d'arrêt (mp.get_time), nil = désactivée ; choix en minutes
local SLEEP_STEPS = { 0, 15, 30, 60, 90, 120 }
local sleep_at = nil
local function sleep_left() return sleep_at and math.max(0, sleep_at - mp.get_time()) or 0 end
local function sleep_label()
  local left = sleep_left()
  if left <= 0 then return L('sleep_off') end
  return string.format(L('sleep_in'), math.ceil(left / 60))
end
-- chaque appui passe au choix suivant (une minuterie entamée compte pour son palier)
local function sleep_cycle()
  local left, nxt = sleep_left(), 1
  for i, m in ipairs(SLEEP_STEPS) do
    if (left <= 0 and m == 0) or (left > 0 and left <= m * 60) then nxt = i % #SLEEP_STEPS + 1; break end
  end
  local m = SLEEP_STEPS[nxt]
  sleep_at = m > 0 and mp.get_time() + m * 60 or nil
  flash(L('sleep') .. ' : ' .. sleep_label())
end
mp.add_periodic_timer(5, function()
  if sleep_at and mp.get_time() >= sleep_at then sleep_at = nil; mp.command('quit') end
end)

-- décalage du son (+ = son plus tard), par pas de 0,1 s jusqu'à ±5 s
local function delay_text(d)
  local t = string.format('%.1f s', d)
  if opts.lang ~= 'en' then t = t:gsub('%.', ',') end
  return (d > 0.04 and '+' or '') .. t
end
local function delay_by(step)
  local d = clamp((mp.get_property_number('audio-delay') or 0) + step, -5, 5)
  d = math.floor(d * 10 + 0.5) / 10
  mp.set_property_number('audio-delay', d)
  flash(L('audio_delay') .. ' : ' .. delay_text(d))
end

-- ------------------------------------------------------------------ rendu

local function draw_controls(A)
  local w, h, u = S.w, S.h, S.u
  local pos = mp.get_property_number('time-pos') or 0
  local dur = mp.get_property_number('duration') or 0
  local paused = mp.get_property_bool('pause')
  local live = is_live()
  local mx = 64 * u
  local ty = 60 * u -- ligne du haut

  -- haut à gauche : titre et épisode
  local title = mp.get_property('media-title') or ''
  text(mx, ty - 26 * u, 7, 38 * u, 700, trunc(title, 40), A)
  if opts.subtitle ~= '' then text(mx, ty + 20 * u, 7, 22 * u, 600, trunc(opts.subtitle, 70), 0.7 * A) end

  -- haut à droite : fermer
  local br = 24 * u
  local bx = w - mx + 4 * u - br
  local hov = S.hover == 'close'
  shape(circle(bx, ty, br), hov and 'FFFFFF' or '3A3A3C', (hov and 0.28 or 0.55) * A)
  icon_close(bx, ty, 22 * u, A)
  hit('close', bx - br, ty - br, bx + br, ty + br, function() mp.command('quit') end)

  -- puis le son : une pastille avec la barre de volume, centrée, puis le haut-parleur
  local vol = clamp(mp.get_property_number('volume') or 100, 0, 100) / 100
  local muted = mp.get_property_bool('mute')
  local sw, ph = 130 * u, 48 * u
  local px2 = bx - br - 14 * u
  local px1 = px2 - (20 * u + sw + 16 * u + 40 * u + 6 * u)
  shape(rrect(px1, ty - ph / 2, px2 - px1, ph, ph / 2), '3A3A3C', 0.55 * A)
  local sx1 = px1 + 20 * u
  local vactive = S.hover == 'vol' or S.vdrag
  local vh = vactive and 8 * u or 5 * u
  local shownVol = S.vdrag and S.vdrag_frac or (muted and 0 or vol)
  shape(rrect(sx1, ty - vh / 2, sw, vh, vh / 2), 'FFFFFF', 0.25 * A)
  if shownVol > 0 then shape(rrect(sx1, ty - vh / 2, math.max(vh, sw * shownVol), vh, vh / 2), 'FFFFFF', 0.95 * A) end
  if vactive then shape(circle(sx1 + sw * shownVol, ty, 8 * u), 'FFFFFF', A) end
  S.vol_x, S.vol_w = sx1, sw
  hit('vol', sx1 - 8 * u, ty - 18 * u, sx1 + sw + 8 * u, ty + 18 * u, nil)
  local mr = 20 * u
  local mxc = sx1 + sw + 16 * u + mr
  if S.hover == 'mute' then shape(circle(mxc, ty, mr), 'FFFFFF', 0.18 * A) end
  icon_speaker(mxc + 4 * u, ty, 24 * u, muted and 0 or vol, muted or vol == 0, A)
  hit('mute', mxc - mr, ty - mr, mxc + mr, ty + mr, function()
    mp.command('cycle mute')
    flash(mp.get_property_bool('mute') and L('muted') or L('unmuted'))
  end)

  -- puis audio et sous-titres
  local qr = 24 * u
  local qx, qy = px1 - 14 * u - qr, ty
  local qh = S.hover == 'tracks' or S.menu
  shape(circle(qx, qy, qr), qh and 'FFFFFF' or '3A3A3C', (qh and 0.3 or 0.55) * A)
  icon_bubble(qx, qy, 20 * u, A)
  hit('tracks', qx - qr, qy - qr, qx + qr, qy + qr, function() S.menu = not S.menu end)

  -- puis l'écran (plusieurs moniteurs) : le lecteur passe sur l'écran suivant
  if #screens() > 1 then
    local ex = qx - qr - 14 * u - qr
    local eh = S.hover == 'screen'
    shape(circle(ex, qy, qr), eh and 'FFFFFF' or '3A3A3C', (eh and 0.3 or 0.55) * A)
    icon_screen(ex, qy, 20 * u, A)
    hit('screen', ex - qr, qy - qr, ex + qr, qy + qr, next_screen)
  end

  -- commandes centrales
  local cx, cy = w / 2, h / 2
  local pr = 46 * u
  hov = S.hover == 'play'
  shape(circle(cx, cy, pr), hov and 'FFFFFF' or '3A3A3C', (hov and 0.3 or 0.5) * A)
  if paused then icon_play(cx + 3 * u, cy, 34 * u, A) else icon_pause(cx, cy, 30 * u, A) end
  hit('play', cx - pr, cy - pr, cx + pr, cy + pr, function() mp.command('cycle pause') end)
  if not live then
    for _, b in ipairs({ { id = 'back10', x = cx - 150 * u, dir = -1, d = -10 }, { id = 'fwd10', x = cx + 150 * u, dir = 1, d = 10 } }) do
      local hb = S.hover == b.id
      local sr = 34 * u
      if hb then shape(circle(b.x, cy, sr + 6 * u), 'FFFFFF', 0.18 * A) end
      icon_skip(b.x, cy, 27 * u, b.dir, A)
      hit(b.id, b.x - sr, cy - sr, b.x + sr, cy + sr, function() seek_rel(b.d) end)
    end
  end

  -- bas : barre de progression et temps
  local barY = h - 92 * u
  local barW = w - 2 * mx
  S.bar_x, S.bar_w = mx, barW
  if not live then
    local active = S.hover == 'bar' or S.drag
    local bh = active and 10 * u or 6 * u
    local frac = S.drag and S.drag_frac or (dur > 0 and pos / dur or 0)
    shape(rrect(mx, barY - bh / 2, barW, bh, bh / 2), 'FFFFFF', 0.22 * A)
    local cache = mp.get_property_number('demuxer-cache-time')
    if cache and dur > 0 and cache > pos then
      shape(rrect(mx, barY - bh / 2, barW * clamp(cache / dur, 0, 1), bh, bh / 2), 'FFFFFF', 0.2 * A)
    end
    if frac > 0 then shape(rrect(mx, barY - bh / 2, math.max(bh, barW * frac), bh, bh / 2), 'FFFFFF', 0.95 * A) end
    if active then
      shape(circle(mx + barW * frac, barY, 9 * u), 'FFFFFF', A, '\\shad0')
      -- bulle avec le temps visé
      local tx = clamp(S.drag and (mx + barW * frac) or S.mx, mx + 50 * u, mx + barW - 50 * u)
      local tf = S.drag and frac or frac_at(S.mx)
      shape(rrect(tx - 48 * u, barY - 58 * u, 96 * u, 34 * u, 17 * u), '1C1C1E', 0.88 * A)
      text(tx, barY - 41 * u, 5, 20 * u, 600, fmt(tf * dur), A)
    end
    hit('bar', mx - 8 * u, barY - 20 * u, mx + barW + 8 * u, barY + 20 * u, nil)
    local shown = S.drag and frac * dur or pos
    text(mx, barY + 30 * u, 4, 21 * u, 500, fmt(shown), 0.8 * A)
    text(mx + barW, barY + 30 * u, 6, 21 * u, 500, '−' .. fmt(dur - shown), 0.8 * A)
  elseif opts.live == 'yes' then
    -- seulement pour une chaîne : un film ou un épisode dont la durée n'est pas encore connue (début du
    -- chargement) n'affiche rien ici
    shape(rrect(mx, barY - 15 * u, 118 * u, 30 * u, 8 * u), 'FF3B30', A)
    text(mx + 59 * u, barY, 5, 16 * u, 700, L('live'), A)
  end

  -- fenêtre audio / sous-titres, sous son bouton (comme le menu de l'iPad) : une liste, « Audio » puis
  -- « Sous-titres » ; elle défile à la molette quand il y a beaucoup de pistes
  if S.menu then
    local rowH, headH, pw = 50 * u, 44 * u, 400 * u
    local items = { { head = L('audio') } }
    local audio = tracks('audio')
    for _, t in ipairs(audio) do items[#items + 1] = { id = t.id, prop = 'aid', label = track_label(t), selected = t.selected } end
    if #audio == 0 then items[#items + 1] = { label = L('no_track') } end
    items[#items + 1] = { head = L('subtitles') }
    local none = { id = 'no', prop = 'sid', label = L('subs_off'), selected = true }
    items[#items + 1] = none
    for _, t in ipairs(tracks('sub')) do
      items[#items + 1] = { id = t.id, prop = 'sid', label = track_label(t), selected = t.selected }
      if t.selected then none.selected = false end
    end
    items[#items + 1] = { head = L('audio_delay') }
    items[#items + 1] = { delay = true }
    items[#items + 1] = { head = L('sleep') }
    items[#items + 1] = { id = 'sleep', label = sleep_label(), action = sleep_cycle }
    local function height(it) return it.head and headH or rowH end
    local px, py = qx + qr - pw, qy + qr + 14 * u
    local avail = barY - 60 * u - py
    -- fenêtre : de la place pour toutes les lignes, ou le plus possible avec défilement
    local total = 0
    for _, it in ipairs(items) do total = total + height(it) end
    local ph2 = math.min(total, avail) + 16 * u
    local maxOff = 0
    do
      local acc = 0
      for i = #items, 1, -1 do
        acc = acc + height(items[i])
        if acc > avail then maxOff = i; break end
      end
    end
    local off = clamp(S.scroll.list or 0, 0, maxOff)
    S.scroll.list = off
    shape(rrect(px, py, pw, ph2, 20 * u), '1C1C1E', 0.95 * A,
      string.format('\\bord%.2f\\3c&HFFFFFF&\\3a%s', 1.2 * u, alpha(0.1 * A)))
    hit('menu', px, py, px + pw, py + ph2, nil)
    S.cols = { { x1 = px, x2 = px + pw, y1 = py, y2 = py + ph2, prop = 'list', max = maxOff } }
    local y = py + 8 * u
    for i = off + 1, #items do
      local it = items[i]
      local ih = height(it)
      if y + ih > py + ph2 - 8 * u + 1 then break end
      if it.head then
        text(px + 24 * u, y + ih / 2 + 4 * u, 4, 17 * u, 700, it.head, 0.5 * A)
      elseif it.delay then
        -- « −0,1 s   valeur   +0,1 s »
        local cy, bw = y + ih / 2 - 2 * u, 110 * u
        for _, b in ipairs({ { 'delay:-', px + 8 * u, -0.1 }, { 'delay:+', px + pw - 8 * u - bw, 0.1 } }) do
          if S.hover == b[1] then shape(rrect(b[2], y, bw, ih - 4 * u, 12 * u), 'FFFFFF', 0.1 * A) end
          text(b[2] + bw / 2, cy, 5, 20 * u, 600, (b[3] < 0 and '−' or '+') .. delay_text(0.1):gsub('^%+', ''), 0.9 * A)
          hit(b[1], b[2], y, b[2] + bw, y + ih - 4 * u, function() delay_by(b[3]) end)
        end
        text(px + pw / 2, cy, 5, 21 * u, 700, delay_text(mp.get_property_number('audio-delay') or 0), A)
      else
        local id = 'trk:' .. tostring(it.prop) .. ':' .. tostring(it.id)
        if S.hover == id and it.id ~= nil then shape(rrect(px + 8 * u, y, pw - 16 * u, ih - 4 * u, 12 * u), 'FFFFFF', 0.1 * A) end
        if it.selected then icon_check(px + 24 * u, y + ih / 2 - 2 * u, 18 * u, A) end
        text(px + 56 * u, y + ih / 2 - 2 * u, 4, 21 * u, it.selected and 600 or 400, trunc(it.label, 26), (it.selected and 1 or 0.82) * A)
        if it.action then
          hit(id, px + 8 * u, y, px + pw - 8 * u, y + ih - 4 * u, it.action)
        elseif it.id ~= nil then
          hit(id, px + 8 * u, y, px + pw - 8 * u, y + ih - 4 * u, function()
            mp.set_property(it.prop, tostring(it.id))
            flash((it.prop == 'sid' and L('subs_prefix') or L('audio_prefix')) .. it.label)
          end)
        end
      end
      y = y + ih
    end
    if off > 0 then text(px + pw - 24 * u, py + 26 * u, 6, 18 * u, 700, '↑', 0.7 * A) end
    if off < maxOff then text(px + pw - 24 * u, py + ph2 - 18 * u, 6, 18 * u, 700, '↓', 0.7 * A) end
  end
end

local function draw_extras()
  local w, h, u = S.w, S.h, S.u
  -- compteur des sauts rapprochés au-dessus du bouton -10 s / +10 s, même commandes masquées
  if S.seek_count ~= 0 and mp.get_time() < S.seek_until then
    local x = w / 2 + (S.seek_count > 0 and 150 or -150) * u
    add(string.format('{\\an2\\pos(%d,%d)\\fn%s\\b700\\fs%d\\bord%d\\shad0\\3c&H000000&\\3a&H70&\\1c&HFFFFFF&}%s',
      r(x), r(h / 2 - 50 * u), FONT, r(30 * u), math.max(1, r(2 * u)),
      esc((S.seek_count > 0 and '+' or '−') .. math.abs(S.seek_count))))
  end
  -- « Épisode suivant » (séries), en bas à droite au-dessus de la barre : avec les commandes, et toujours
  -- pendant les 20 dernières secondes, où il se remplit ; plein, l'épisode suivant démarre (fin de l'épisode)
  local left, fill = next_state()
  if left and (S.alpha > 0.05 or left <= NEXT_FILL) then
    -- pastille à la taille de son texte, comme sur iPad et Android
    local fs, pad, iw = 17 * u, 18 * u, 14 * u
    local label = L(opts.live == 'yes' and 'prev_channel' or 'next')
    -- largeur estimée du texte (Inter gras) : nombre de lettres (UTF-8), moins une
    local tw = (select(2, label:gsub('[^\128-\191]', '')) - 1) * 0.41 * fs
    local bw, bh = pad + tw + 9 * u + iw + pad, 40 * u
    local x2 = w - 64 * u
    local y = h - 92 * u - 40 * u - bh
    local hov = S.hover == 'next'
    if fill > 0 then
      -- compte à rebours : pastille sombre qui se remplit de blanc
      shape(rrect(x2 - bw, y, bw, bh, bh / 2), '1C1C1E', 0.85)
      shape(rrect(x2 - bw, y, math.max(bh, bw * fill), bh, bh / 2), 'FFFFFF', hov and 0.5 or 0.38)
    else
      shape(rrect(x2 - bw, y, bw, bh, bh / 2), 'FFFFFF', hov and 1 or 0.92)
    end
    local ink = fill > 0 and 'FFFFFF' or '000000'
    text(x2 - pad - iw - 9 * u, y + bh / 2, 6, fs, 700, label, 1, ink)
    icon_next(x2 - pad - iw / 2, y + bh / 2, iw, ink, 1)
    hit('next', x2 - bw, y, x2, y + bh, go_next)
  end
  -- chargement
  if S.buffering then
    local rad = (S.alpha > 0.05 and 58 or 30) * u
    shape(poly(ring(w / 2, h / 2, rad, 4 * u, S.spin, S.spin + 260, false)), 'FFFFFF', 0.9)
  end
  -- message court (piste choisie, volume…)
  if S.flash and mp.get_time() < S.flash_until then
    local fw = math.min(w - 40 * u, (#S.flash * 11 + 60) * u)
    shape(rrect(w / 2 - fw / 2, h - 230 * u, fw, 46 * u, 23 * u), '1C1C1E', 0.9)
    text(w / 2, h - 207 * u, 5, 19 * u, 600, S.flash, 1)
  else
    S.flash = nil
  end
end

-- dégradés haut et bas pour la lisibilité (couche séparée)
local function draw_backdrop()
  local A = math.floor(S.alpha * 20 + 0.5) / 20 -- par paliers de 5 % : peu de recalculs pendant les fondus
  local key = S.w .. 'x' .. S.h .. ':' .. A
  if key == backdrop_key then return end
  backdrop_key = key
  local w, h = S.w, S.h
  if A <= 0.01 then
    backdrop.data = ''
  else
    backdrop.data = table.concat({
      '{\\an7\\pos(0,0)\\bord0\\shad0\\1c&H000000&\\1a' .. alpha(0.5 * A) .. '\\blur' .. r(h * 0.07) .. '\\p3}' .. rrect(-60, -h * 0.2, w + 120, h * 0.36, 0) .. '{\\p0}',
      '{\\an7\\pos(0,0)\\bord0\\shad0\\1c&H000000&\\1a' .. alpha(0.78 * A) .. '\\blur' .. r(h * 0.09) .. '\\p3}' .. rrect(-60, h * 0.64, w + 120, h * 0.6, 0) .. '{\\p0}',
    }, '\n')
  end
  backdrop.res_x, backdrop.res_y = w, h
  backdrop:update()
end

render = function()
  if S.w <= 0 or S.h <= 0 then return end
  draw_backdrop()
  out, S.hits = {}, {}
  if S.alpha > 0.01 and not S.idle then draw_controls(S.alpha) end
  draw_extras()
  -- survol : recalculé avec les zones de ce rendu
  local h = (S.inside and hit_at(S.mx, S.my)) or nil
  local hover = h and h.id or nil
  if hover ~= S.hover then
    S.hover = hover
    out, S.hits = {}, {}
    if S.alpha > 0.01 and not S.idle then draw_controls(S.alpha) end
    draw_extras()
  end
  if #out == 0 then
    if S.empty then return end
    S.empty = true
  else
    S.empty = false
  end
  overlay.res_x, overlay.res_y = S.w, S.h
  overlay.data = table.concat(out, '\n')
  overlay:update()
end

-- ------------------------------------------------------------------ visibilité et animation
local anim
local function animating() return S.alpha ~= S.target or S.buffering end
anim = mp.add_periodic_timer(1 / 60, function()
  local step = (1 / 60) / FADE
  if S.alpha < S.target then S.alpha = math.min(S.target, S.alpha + step)
  elseif S.alpha > S.target then S.alpha = math.max(S.target, S.alpha - step) end
  S.spin = (S.spin + 7) % 360
  render()
  if not animating() then anim:kill() end
end)
anim:kill()
local function animate() if not anim:is_enabled() then anim:resume() end end

local function set_visible(v)
  local t = v and 1 or 0
  if S.target == t then return end
  S.target = t
  if not v then S.menu = false; S.scroll = { list = 0 } end
  -- les sous-titres remontent quand les commandes sont affichées
  mp.set_property_number('sub-pos', v and 78 or 100)
  animate()
end

-- au plus un rafraîchissement par image, mais sans attendre quand on peut dessiner tout de suite :
-- sous Windows, l'horloge des minuteries n'avance que toutes les ~15,6 ms, donc une attente de 16 ms
-- y dure en réalité ~31 ms (30 images/s seulement). On dessine donc immédiatement si la dernière image
-- date d'au moins 1/60 s, et on ne programme un rattrapage que pour les événements trop rapprochés.
local FRAME = 1 / 60
local last_render = 0
local render_timer = nil
local function request_render()
  local now = mp.get_time()
  if now - last_render >= FRAME then
    if render_timer then render_timer:kill(); render_timer = nil end
    last_render = now
    render()
  elseif not render_timer then
    render_timer = mp.add_timeout(FRAME - (now - last_render), function()
      render_timer = nil
      last_render = mp.get_time()
      render()
    end)
  end
end

seek_rel = function(d)
  -- le compteur ne compte que les sauts possibles (pas « −30 » à 3 s du début, ni au-delà de la fin)
  local pos, dur = mp.get_property_number('time-pos') or 0, mp.get_property_number('duration') or 0
  local possible = d < 0 and pos >= 1 or d > 0 and (dur <= 0 or dur - pos > 10)
  mp.commandv('seek', tostring(d), 'relative+exact')
  if not possible then return end
  if S.seek_count ~= 0 and (S.seek_count > 0) ~= (d > 0) then S.seek_count = 0 end
  if mp.get_time() >= S.seek_until then S.seek_count = 0 end
  S.seek_count = S.seek_count + d
  S.seek_until = mp.get_time() + 1
  request_render()
  -- une seconde sans nouvel appui : le compteur disparaît
  mp.add_timeout(1.05, request_render)
end

local function activity()
  S.last = mp.get_time()
  set_visible(true)
  request_render()
end

mp.add_periodic_timer(0.25, function()
  local paused = mp.get_property_bool('pause')
  local over = S.inside and (S.my > S.h - 230 * S.u or S.my < 120 * S.u)
  if S.target == 1 and not paused and not S.menu and not S.drag and not S.vdrag and not over and mp.get_time() - S.last > HIDE_AFTER then
    set_visible(false)
  end
  local buf = mp.get_property_bool('paused-for-cache') or mp.get_property_bool('seeking') or mp.get_property_number('time-pos') == nil
  if buf ~= S.buffering then S.buffering = buf; if buf then animate() end end
  if not anim:is_enabled() then render() end
end)

-- ------------------------------------------------------------------ souris
mp.observe_property('osd-dimensions', 'native', function(_, d)
  if not d or d.w <= 0 then return end
  S.w, S.h = d.w, d.h
  S.u = clamp(d.h / 1080, 0.55, 2)
  render()
end)

mp.observe_property('mouse-pos', 'native', function(_, m)
  if not m then return end
  local moved = m.x ~= S.mx or m.y ~= S.my
  S.mx, S.my, S.inside = m.x, m.y, m.hover ~= false
  if S.drag then S.drag_frac = frac_at(m.x); seek_frac(S.drag_frac, false) end
  if S.vdrag then set_volume_at(m.x) end
  if moved and S.inside then activity() else request_render() end
end)

local function click_up()
  if S.vdrag then S.vdrag = false; return end
  if S.drag then
    S.drag = false
    seek_frac(S.drag_frac, true)
    return
  end
  local h = hit_at(S.mx, S.my)
  local id = h and h.id or '__video'
  if id ~= S.press then return end
  if h and h.fn then
    h.fn()
  elseif id == '__video' then
    if S.menu then S.menu = false
    elseif S.alpha > 0.5 then mp.command('cycle pause') end
  end
end

local function click_down()
  local h = hit_at(S.mx, S.my)
  S.press = h and h.id or '__video'
  if S.press == 'vol' then
    S.vdrag = true
    set_volume_at(S.mx)
  end
  if S.press == 'bar' and not is_live() then
    S.drag = true
    S.drag_frac = frac_at(S.mx)
    seek_frac(S.drag_frac, false)
  end
end

mp.add_forced_key_binding('MBTN_LEFT', 'nova-click', function(e)
  if e.event == 'down' then click_down()
  elseif e.event == 'up' then click_up()
  elseif e.event == 'press' then click_down(); click_up() end
  activity()
end, { complex = true })

-- double clic : mpv passe en plein écran (ou en sort). Sur un bouton (+10 s appuyé vite plusieurs fois…),
-- c'est seulement deux appuis, déjà comptés par MBTN_LEFT : l'écran ne doit pas rétrécir puis grandir.
-- Sur l'image elle-même, le double clic garde son effet habituel.
mp.add_forced_key_binding('MBTN_LEFT_DBL', 'nova-dblclick', function()
  if hit_at(S.mx, S.my) then return end
  toggle_fullscreen()
end)

-- ------------------------------------------------------------------ clavier
local function key(name, fn, repeatable)
  mp.add_forced_key_binding(name, 'nova-' .. name, function() fn(); activity() end, { repeatable = repeatable })
end

-- molette : fait défiler la colonne du menu survolée, sinon règle le volume
local function wheel(delta)
  if S.menu then
    for _, c in ipairs(S.cols) do
      if S.mx >= c.x1 and S.mx <= c.x2 and S.my >= c.y1 and S.my <= c.y2 then
        S.scroll[c.prop] = clamp((S.scroll[c.prop] or 0) + delta, 0, c.max)
        return true
      end
    end
  end
  return false
end

local function volume(delta)
  mp.commandv('add', 'volume', tostring(delta))
  flash(string.format(L('volume'), r(mp.get_property_number('volume') or 0)))
end

local function cycle_track(kind, prop)
  mp.commandv('cycle', prop)
  flash((kind == 'sub' and L('subs_prefix') or L('audio_prefix')) .. current_label(kind))
end

key('SPACE', function() mp.command('cycle pause') end)
key('p', function() mp.command('cycle pause') end)
key('LEFT', function() if not is_live() then seek_rel(-10) end end, true)
key('RIGHT', function() if not is_live() then seek_rel(10) end end, true)
key('UP', function() volume(5) end, true)
key('DOWN', function() volume(-5) end, true)
key('WHEEL_UP', function() if not wheel(-1) then volume(5) end end, true)
key('WHEEL_DOWN', function() if not wheel(1) then volume(-5) end end, true)
key('m', function() mp.command('cycle mute'); flash(mp.get_property_bool('mute') and L('muted') or L('unmuted')) end)
key('s', function() cycle_track('sub', 'sid') end)
key('a', function() cycle_track('audio', 'aid') end)
key('f', toggle_fullscreen)
key('n', go_next)
key('e', next_screen)
key('ESC', function() if S.menu then S.menu = false else mp.command('quit') end end)

-- ------------------------------------------------------------------ état du lecteur
mp.observe_property('volume', 'number', function() request_render() end)
mp.observe_property('mute', 'bool', function() request_render() end)
mp.observe_property('pause', 'bool', function(_, p) if p then activity() else render() end end)
mp.observe_property('track-list', 'native', function() if S.menu then render() end end)
mp.register_event('file-loaded', function() nexting = false; activity() end)

-- Coco IPTV envoie un signe de vie toutes les 5 s : s'il n'arrive plus pendant 30 s (Coco IPTV a planté), mpv se ferme
-- au lieu de rester en plein écran avec la connexion au compte IPTV ouverte. Le premier signe attendu arme la
-- surveillance : un mpv lancé à la main, sans Coco IPTV, n'est jamais fermé.
local last_alive = nil
mp.register_script_message('nova-alive', function() last_alive = mp.get_time() end)
mp.add_periodic_timer(5, function()
  if last_alive and mp.get_time() - last_alive > 30 then mp.command('quit') end
end)
-- entre deux épisodes : écran noir avec le cercle de chargement, sans les commandes
-- filet de sécurité : sans vidéo envoyée par l'application (lien coupé avec elle…), le lecteur ne reste
-- pas ouvert indéfiniment sur l'écran noir (l'application, elle, ferme après 15 s d'attente)
local IDLE_QUIT = 25
local idle_timer
mp.observe_property('idle-active', 'bool', function(_, v)
  S.idle = v == true
  if idle_timer then idle_timer:kill(); idle_timer = nil end
  if S.idle then
    S.menu = false; set_visible(false); S.buffering = true; animate()
    idle_timer = mp.add_timeout(IDLE_QUIT, function() if S.idle then mp.command('quit') end end)
  end
  render()
end)

S.last = mp.get_time()
