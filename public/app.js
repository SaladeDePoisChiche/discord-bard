import { Remote } from "./remote.js";

const $ = (id) => document.getElementById(id);
const audio = $("audio");
const cards = [...document.querySelectorAll(".card")];
const MAX_FAILURES = 3;
// Scènes trop différentes pour en lancer une d'office : la carte ouvre sa liste.
const LIST_FIRST = new Set(["ville", "situations"]);
const PLAY = "M7 4l13 8-13 8z";
const PAUSE = "M6 4h4v16H6zM14 4h4v16h-4z";

let moods = {};
let mood = null;
let track = null;
let deck = []; // morceaux restants avant de remélanger
let failures = 0;
let notice = "";
let noticeTimer;
let pendingTime = null; // position à rejoindre dès que le fichier est prêt
let output = "phone"; // ou "discord" : une seule sortie à la fois
const remote = new Remote(syncRemote, (text) => say(text));

const isPlaying = () => (output === "discord" ? remote.online && remote.playing : !audio.paused);

// Gardé d'une partie à l'autre : la position de chaque morceau (par adresse),
// et le dernier morceau joué dans chaque ambiance.
const STORAGE = "bard-positions";
let positions = {};
let lastPlayed = {};
try {
  ({ positions = {}, lastPlayed = {} } = JSON.parse(localStorage.getItem(STORAGE)) ?? {});
} catch {}

function remember() {
  if (!track) return;
  if (output === "discord") {
    if (remote.url !== track.url) return;
    positions[track.url] = remote.position();
  } else {
    // Fichier pas chargé (coupure réseau) : la position lue vaudrait 0.
    if (pendingTime === null && !audio.readyState) return;
    positions[track.url] = pendingTime ?? audio.currentTime;
  }
  lastPlayed[mood] = track.url;
  try {
    localStorage.setItem(STORAGE, JSON.stringify({ positions, lastPlayed }));
  } catch {}
}

const label = (id) => $(id).querySelector("b").textContent;
const tracksOf = (id) => moods[id] ?? [];

function statusText(playing) {
  if (output === "phone") return track && !playing ? "En pause" : "Sur le téléphone";
  if (!remote.online) return "Bot déconnecté";
  if (!remote.channel) return "Entre dans un salon vocal";
  return track && !playing ? "En pause" : `Dans « ${remote.channel} »`;
}

function render() {
  const playing = isPlaying();
  if (mood) document.body.dataset.a = mood;
  document.body.classList.toggle("paused", !playing);
  for (const card of cards) {
    const active = card.id === mood;
    const empty = !tracksOf(card.id).length;
    card.setAttribute("aria-pressed", active);
    card.classList.toggle("empty", empty);
    card.querySelector("small").textContent = active ? (playing ? "En cours" : "En pause") : empty ? "Aucun morceau" : "";
  }
  $("track").textContent = track?.title ?? "Choisis une ambiance";
  $("status").textContent = notice || statusText(playing);
  $("play-icon").setAttribute("d", playing ? PAUSE : PLAY);
  $("play").setAttribute("aria-label", playing ? "Pause" : "Lecture");
  $("play").disabled = $("next").disabled = $("now").disabled = !track;
  $("out-phone").setAttribute("aria-pressed", output === "phone");
  $("out-discord").setAttribute("aria-pressed", output === "discord");
  const volume = Math.round(remote.volume * 100);
  $("volume-row").hidden = output !== "discord" || !remote.online;
  $("volume").value = volume;
  $("volume").style.setProperty("--at", `${volume}%`);
  $("volume-value").textContent = `${volume} %`;
  $("out-discord").disabled = output === "phone" && !remote.online;
}

function say(text) {
  notice = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice = ""; render(); }, 5000);
  render();
}

function shuffle(list) {
  const result = [...list];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function resume() {
  // Un refus (changement rapide, blocage d'iOS) laisse simplement l'appli en pause.
  audio.play().catch(render);
}

/** Les morceaux du même sous-genre que celui en cours, ou toute l'ambiance si elle vient de changer. */
function candidates() {
  const all = tracksOf(mood);
  const current = all.find((t) => t.url === track?.url);
  return current ? all.filter((t) => t.group === current.group) : all;
}

function next() {
  if (!deck.length) {
    deck = shuffle(candidates());
    // Pas deux fois de suite le même morceau.
    if (deck.length > 1 && deck.at(-1).url === track?.url) deck.unshift(deck.pop());
  }
  const upcoming = deck.pop();
  if (!upcoming) return;
  // Seul dans son ambiance, le morceau repart du début.
  if (upcoming.url === track?.url) start(upcoming, 0);
  else start(upcoming);
}

/** Sur Discord, rien ne change tant que le bot n'est pas là pour obéir. */
function canPlay() {
  if (output === "phone" || remote.online) return true;
  say("Le bot n’est pas connecté");
  return false;
}

function skip() {
  if (!canPlay()) return;
  remember();
  next();
}

/** Lance un morceau précis d'une ambiance, là où il s'était arrêté. */
function pick(chosen, id) {
  if (!canPlay()) return;
  if (chosen.url === track?.url) {
    if (!isPlaying()) toggle();
    return;
  }
  remember();
  failures = 0;
  notice = "";
  mood = id;
  deck = [];
  start(chosen);
}

function start(newTrack, time = positions[newTrack.url] ?? 0) {
  track = newTrack;
  if (output === "discord") {
    remote.play(track.url, time);
    remember();
    render();
    return;
  }
  pendingTime = time;
  audio.src = track.url;
  resume();
  remember();
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: label(mood),
      album: "Bard",
      artwork: [{ src: "/icon-512.png", sizes: "512x512", type: "image/png" }],
    });
  }
  render();
}

function choose(id) {
  const listFirst = LIST_FIRST.has(id);
  if (id === mood && !listFirst) return; // évite une coupure accidentelle
  if (!tracksOf(id).length) {
    say(`Aucun morceau dans « ${label(id)} »`);
    loadLibrary();
    return;
  }
  if (listFirst) {
    openList(id); // la musique en cours continue jusqu'au choix
    return;
  }
  if (!canPlay()) return;
  remember();
  mood = id;
  failures = 0;
  notice = "";
  const last = tracksOf(id).find((t) => t.url === lastPlayed[id]);
  deck = [];
  if (last) start(last);
  else next();
}

function toggle() {
  if (!track || !canPlay()) return;
  if (output === "discord") {
    if (remote.url !== track.url) start(track);
    else if (remote.playing) remote.pause();
    else remote.resume();
    remember();
    render();
  } else if (!audio.paused) audio.pause();
  else if (audio.error) start(track);
  else resume();
}

/** Passe le son d'une sortie à l'autre, au même endroit du morceau. */
function setOutput(target) {
  if (target === output || (target === "discord" && !remote.online)) return;
  const playing = isPlaying();
  remember();
  notice = "";
  output = target;
  if (target === "discord") {
    audio.pause();
    if (track) remote.play(track.url, positions[track.url] ?? 0, !playing);
  } else {
    remote.stop();
    if (track) start(track);
    if (!playing) audio.pause();
  }
  render();
}

const VOLUME = "bard-volume";
try {
  const saved = localStorage.getItem(VOLUME);
  if (saved !== null && saved >= 0 && saved <= 1) remote.volume = Number(saved);
} catch {}

function changeVolume(volume) {
  remote.setVolume(volume);
  try {
    localStorage.setItem(VOLUME, volume);
  } catch {}
  render();
}

/** Le bot a donné de ses nouvelles : l'appli se cale sur ce qu'il joue. */
function syncRemote() {
  // Appli rouverte en pleine partie : le bot joue déjà.
  if (output === "phone" && remote.online && remote.playing && audio.paused) output = "discord";
  if (output === "discord" && remote.url && remote.url !== track?.url) {
    for (const [id, tracks] of Object.entries(moods)) {
      const found = tracks.find((t) => t.url === remote.url);
      if (!found || !cards.some((card) => card.id === id)) continue;
      mood = id;
      track = found;
      deck = [];
    }
  }
  if (output === "discord") remember();
  render();
}

function progress({ url }) {
  const minutes = Math.floor((positions[url] ?? 0) / 60);
  if (!minutes) return "";
  return minutes < 60 ? `Reprend à ${minutes} min` : `Reprend à ${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}

const compare = (a, b) => a.localeCompare(b, "fr", { numeric: true });
const capitalize = (text) => text[0].toUpperCase() + text.slice(1);

function listButton(text, detail, current, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.setAttribute("aria-current", current);
  if (detail) button.append(Object.assign(document.createElement("small"), { textContent: detail }));
  button.addEventListener("click", onClick);
  return button;
}

/** Dessin d'un sous-genre, s'il en a un. Les autres gardent un bouton simple. */
function groupArt(id, name) {
  const key = `${id}/${name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()}`;
  if (key === "ville/exterieur") return $("ville").querySelector("svg").cloneNode(true);
  if (key === "ville/interieur") return $("art-interieur").content.firstElementChild.cloneNode(true);
  return null;
}

function groupButton(id, name, detail, current, onClick) {
  const button = listButton(capitalize(name), detail, current, onClick);
  const art = groupArt(id, name);
  if (art) {
    const text = document.createElement("div");
    text.append(Object.assign(document.createElement("b"), { textContent: capitalize(name) }), button.querySelector("small"));
    button.className = "card";
    button.replaceChildren(art, text);
  }
  return button;
}

/** Sans sous-genre choisi : un bouton par sous-dossier, puis les morceaux rangés hors sous-dossier. */
function fillList(id, group = "") {
  const all = tracksOf(id);
  const playing = all.find((t) => t.url === track?.url);
  const state = isPlaying() ? "En cours" : "En pause";
  const groups = group ? [] : [...new Set(all.map((t) => t.group))].filter(Boolean).sort(compare);

  $("list-title").textContent = group ? capitalize(group) : label(id);
  $("list-back").hidden = !group;
  $("list-back").onclick = () => {
    fillList(id);
    $("list-title").focus();
  };

  $("groups").replaceChildren(...groups.map((name) => {
    const count = all.filter((t) => t.group === name).length;
    const current = playing?.group === name;
    return groupButton(id, name, current ? state : `${count} ${count > 1 ? "morceaux" : "morceau"}`, current, () => {
      fillList(id, name);
      $("list-body").scrollTop = 0;
      $("list-title").focus();
    });
  }));

  const shown = all.filter((t) => t.group === group).sort((a, b) => compare(a.title, b.title));
  $("tracks").replaceChildren(...shown.map((item) => {
    const current = item === playing;
    const row = document.createElement("li");
    row.append(listButton(item.title, current ? state : progress(item), current, () => {
      $("list").close();
      pick(item, id);
    }));
    return row;
  }));
}

function expandList(full) {
  $("list").classList.toggle("full", full);
  $("list-expand").setAttribute("aria-expanded", full);
  $("list-expand").setAttribute("aria-label", full ? "Réduire la liste" : "Agrandir la liste");
}

function openList(id, group) {
  fillList(id, group);
  expandList(false);
  $("list").showModal();
  $("list-title").focus(); // sinon le navigateur sélectionne le premier bouton
  $("list-body").scrollTop = 0;
}

function showLogin(message = "") {
  audio.pause();
  remote.disconnect();
  $("list").close();
  $("app").hidden = true;
  $("login").hidden = false;
  $("login-error").textContent = message;
}

const ERRORS = {
  no_code: "Le code d’accès n’est pas encore configuré dans Cloudflare.",
  wrong_code: "Ce n’est pas le bon code.",
  too_many: "Trop d’essais. Attends une minute.",
};

/** Renvoie true si la bibliothèque est à jour. */
async function loadLibrary() {
  let response;
  try {
    response = await fetch("/api/library");
  } catch {
    $("app").hidden = !$("login").hidden;
    say("Pas de connexion");
    return false;
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 || data.error === "no_code") {
    showLogin(ERRORS[data.error] ?? "");
    return false;
  }
  $("login").hidden = true;
  $("app").hidden = false;
  if (!response.ok) {
    say("Musique inaccessible, réessaie");
    return false;
  }
  moods = data.moods;
  remote.connect();
  syncRemote();
  return true;
}

addEventListener("keydown", () => document.documentElement.classList.add("keyboard"));
addEventListener("pointerdown", () => document.documentElement.classList.remove("keyboard"));

for (const card of cards) card.addEventListener("click", () => choose(card.id));
$("out-phone").addEventListener("click", () => setOutput("phone"));
$("out-discord").addEventListener("click", () => setOutput("discord"));
$("volume").addEventListener("input", () => changeVolume($("volume").value / 100));
$("play").addEventListener("click", toggle);
$("next").addEventListener("click", skip);
$("now").addEventListener("click", () => {
  // Directement dans le sous-genre en cours ; la flèche ramène aux autres.
  openList(mood, tracksOf(mood).find((t) => t.url === track?.url)?.group);
});
$("list-close").addEventListener("click", () => $("list").close());
$("list-expand").addEventListener("click", () => expandList(!$("list").classList.contains("full")));
$("list").addEventListener("click", (event) => {
  // Toucher au-dessus du panneau le ferme.
  if (event.target === $("list") && event.clientY < $("list").getBoundingClientRect().top) $("list").close();
});

// Pas d'événement "ended" : chaque morceau tourne en boucle (attribut loop).
audio.addEventListener("play", render);
audio.addEventListener("pause", () => { if (output === "phone" && !audio.error) remember(); render(); });
audio.addEventListener("loadedmetadata", () => {
  if (pendingTime) audio.currentTime = pendingTime;
  pendingTime = null;
});
audio.addEventListener("timeupdate", () => {
  if (output === "phone" && pendingTime === null && Math.abs(audio.currentTime - (positions[track?.url] ?? 0)) > 5) remember();
});
addEventListener("pagehide", () => { if (output === "discord" || !audio.error) remember(); });
audio.addEventListener("playing", () => { failures = 0; notice = ""; render(); });
audio.addEventListener("error", async () => {
  if (output !== "phone") return;
  const failed = track;
  failures++;
  // Recharger la liste repère aussi une session expirée ou une coupure réseau.
  const ok = await loadLibrary();
  if (track !== failed) return;
  // D'abord réessayer au même endroit (coupure réseau), puis passer au suivant.
  if (ok && failures === 1) start(failed);
  else if (ok && failures < MAX_FAILURES) next();
  else {
    audio.pause();
    say("Lecture impossible");
  }
});

if ("mediaSession" in navigator) {
  navigator.mediaSession.setActionHandler("play", toggle);
  navigator.mediaSession.setActionHandler("pause", () => { if (isPlaying()) toggle(); });
  navigator.mediaSession.setActionHandler("nexttrack", skip);
}

// De nouveaux mp3 ont pu être ajoutés pendant que l'appli était en arrière-plan.
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !$("login").hidden) return;
  remote.reconnect(); // iOS coupe le lien en arrière-plan, parfois sans prévenir
  loadLibrary();
});

$("login").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("login-error").textContent = "";
  try {
    const response = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: $("code").value }),
    });
    if (response.ok) {
      $("code").value = "";
      await loadLibrary();
    } else {
      const { error } = await response.json().catch(() => ({}));
      $("login-error").textContent = ERRORS[error] ?? "Connexion impossible, réessaie.";
    }
  } catch {
    $("login-error").textContent = "Pas de connexion.";
  }
});

loadLibrary();
