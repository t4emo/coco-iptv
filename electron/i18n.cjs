// Messages du moteur montrés à l'utilisateur (erreurs, lecteur), dans la langue de l'interface.
// La langue est donnée par l'interface (app:setLang) ; avant, celle de l'ordinateur (voir main.cjs).

const MESSAGES = {
  fr: {
    loginRequired: 'Identifiant et mot de passe requis',
    loginWrong: 'Identifiant ou mot de passe incorrect',
    actionRefused: 'Action refusée',
    actionRefusedNamed: 'Action refusée : {0}',
    paramRefused: 'Paramètre refusé : {0}',
    badAddress: 'Adresse invalide',
    tooLarge: 'Réponse trop volumineuse',
    serverTimeout: 'Le serveur ne répond pas',
    serverUnreachable: 'Serveur injoignable',
    serverNotFound: 'Adresse du serveur introuvable, vérifie qu’elle est bien écrite',
    serverRefused: 'Le serveur refuse la connexion, vérifie le port',
    serverCert: 'Certificat du serveur invalide, essaie avec http://',
    serverError: 'Erreur du serveur ({0})',
    serverUnreadable: 'Réponse du serveur illisible',
    unknownStream: 'Type de flux inconnu',
    badId: 'Identifiant invalide',
    tmdbKeyMissing: 'Ajoute ta clé TMDB dans les Réglages',
    tmdbKeyInvalid: 'Clé TMDB invalide : colle la « clé d\'API » ou le « jeton d\'accès en lecture »',
    tmdbUnreachable: 'TMDB est injoignable',
    tmdbKeyRefused: 'Clé TMDB refusée',
    tmdbNotFound: 'Introuvable sur TMDB',
    tmdbTooMany: 'Trop de recherches TMDB, réessaie dans quelques secondes',
    tmdbError: 'Erreur TMDB ({0})',
    tmdbEmpty: 'Recherche vide',
    tmdbBadId: 'Identifiant TMDB invalide',
    tmdbBadType: 'Type TMDB invalide',
    searchUnreachable: 'Wikidata est injoignable',
    searchTooMany: 'Trop de recherches, réessaie dans une minute',
    searchNotFound: 'Introuvable sur Wikidata',
    unknownLink: 'Lien inconnu',
    badTrailer: 'Bande-annonce invalide',
    badAccount: 'Compte invalide',
    accountNotFound: 'Compte introuvable',
    passwordUnreadable: 'Mot de passe illisible (trousseau du système modifié). Supprime ce compte et reconnecte-toi.',
    badKey: 'Clé invalide',
    playRefused: 'Lien de lecture refusé',
    noPlayer: 'Aucun lecteur trouvé. Installe mpv (recommandé) ou VLC.',
    playFailed: 'Impossible de lire ce flux : il est peut-être indisponible, ou ton abonnement est déjà utilisé sur un autre appareil.',
    connectionLost: 'La connexion au flux a été perdue.',
    mpvStartFailed: "mpv n'a pas pu démarrer : il est peut-être trop ancien. Mets-le à jour (version 0.36 ou plus récente).",
    mpvNoAnswer: 'Le lecteur mpv ne répond pas.',
    mpvLaunchFailed: 'Impossible de lancer mpv : {0}',
    vlcLaunchFailed: 'Impossible de lancer VLC : {0}',
  },
  en: {
    loginRequired: 'Username and password required',
    loginWrong: 'Wrong username or password',
    actionRefused: 'Action refused',
    actionRefusedNamed: 'Action refused: {0}',
    paramRefused: 'Parameter refused: {0}',
    badAddress: 'Invalid address',
    tooLarge: 'Response too large',
    serverTimeout: 'The server is not responding',
    serverUnreachable: 'Server unreachable',
    serverNotFound: 'Server address not found, check how it is written',
    serverRefused: 'The server refuses the connection, check the port',
    serverCert: 'Invalid server certificate, try with http://',
    serverError: 'Server error ({0})',
    serverUnreadable: 'Unreadable server response',
    unknownStream: 'Unknown stream type',
    badId: 'Invalid ID',
    tmdbKeyMissing: 'Add your TMDB key in Settings',
    tmdbKeyInvalid: 'Invalid TMDB key: paste the “API key” or the “API read access token”',
    tmdbUnreachable: 'TMDB is unreachable',
    tmdbKeyRefused: 'TMDB key refused',
    tmdbNotFound: 'Not found on TMDB',
    tmdbTooMany: 'Too many TMDB searches, try again in a few seconds',
    tmdbError: 'TMDB error ({0})',
    tmdbEmpty: 'Empty search',
    tmdbBadId: 'Invalid TMDB ID',
    tmdbBadType: 'Invalid TMDB type',
    searchUnreachable: 'Wikidata is unreachable',
    searchTooMany: 'Too many searches, try again in a minute',
    searchNotFound: 'Not found on Wikidata',
    unknownLink: 'Unknown link',
    badTrailer: 'Invalid trailer',
    badAccount: 'Invalid account',
    accountNotFound: 'Account not found',
    passwordUnreadable: 'Password unreadable (system keychain changed). Remove this account and sign in again.',
    badKey: 'Invalid key',
    playRefused: 'Playback link refused',
    noPlayer: 'No player found. Install mpv (recommended) or VLC.',
    playFailed: 'Unable to play this stream: it may be unavailable, or your subscription is already in use on another device.',
    connectionLost: 'The connection to the stream was lost.',
    mpvStartFailed: 'mpv could not start: it may be too old. Update it (version 0.36 or later).',
    mpvNoAnswer: 'The mpv player is not responding.',
    mpvLaunchFailed: 'Unable to start mpv: {0}',
    vlcLaunchFailed: 'Unable to start VLC: {0}',
  },
}

let current = 'fr'

/** 'fr' ou 'en' ; toute autre valeur : null */
const valid = (lang) => (lang === 'fr' || lang === 'en' ? lang : null)

/** Langue par défaut d'après celle de l'ordinateur (« fr-FR », « fr »… → français, sinon anglais). */
const fromLocale = (locale) => (/^fr\b/i.test(String(locale || '')) ? 'fr' : 'en')

function setLang(lang) {
  const v = valid(lang)
  if (!v) throw new Error('Langue invalide')
  current = v
  return v
}
const getLang = () => current

/** Message traduit ; {0}, {1}… remplacés par les valeurs. `lang` : une langue précise (sinon la langue en cours). */
function t(key, vars = [], lang = current) {
  const table = MESSAGES[valid(lang) || current]
  const s = table[key] ?? MESSAGES.fr[key] ?? key
  return s.replace(/\{(\d)\}/g, (_m, i) => String(vars[Number(i)] ?? ''))
}

module.exports = { t, setLang, getLang, valid, fromLocale, MESSAGES }
