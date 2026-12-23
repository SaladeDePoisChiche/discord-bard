const $ = (id) => document.getElementById(id);
const audio = $("audio");
const cards = [...document.querySelectorAll(".card")];
const MAX_FAILURES = 3;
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

// Où en est chaque ambiance : { taverne: { url, time } }. Gardé d'une partie à l'autre.
const PLACES = "bard-places";
let places = {};
try {
  places = JSON.parse(localStorage.getItem(PLACES)) ?? {};
} catch {}

function remember() {
  // Fichier pas chargé (coupure réseau) : la position lue vaudrait 0.
  if (!track || (pendingTime === null && !audio.readyState)) return;
  places[mood] = { url: track.url, time: pendingTime ?? audio.currentTime };
  try {
    localStorage.setItem(PLACES, JSON.stringify(places));
  } catch {}
}

const label = (id) => $(id).querySelector("b").textContent;
const tracksOf = (id) => moods[id] ?? [];

function render() {
  const playing = !audio.paused;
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
  $("status").textContent = notice || (track && !playing ? "En pause" : "Sur le téléphone");
  $("play-icon").setAttribute("d", playing ? PAUSE : PLAY);
  $("play").setAttribute("aria-label", playing ? "Pause" : "Lecture");
  $("play").disabled = $("next").disabled = !track;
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

function next() {
  if (!deck.length) {
    deck = shuffle(tracksOf(mood));
    // Pas deux fois de suite le même morceau.
    if (deck.length > 1 && deck.at(-1).url === track?.url) deck.unshift(deck.pop());
  }
  const upcoming = deck.pop();
  if (upcoming) start(upcoming);
}

function start(newTrack, time = 0) {
  track = newTrack;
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
  if (id === mood) return; // évite une coupure accidentelle
  if (!tracksOf(id).length) {
    say(`Aucun morceau dans « ${label(id)} »`);
    loadLibrary();
    return;
  }
  remember();
  mood = id;
  failures = 0;
  notice = "";
  const place = places[id];
  const last = tracksOf(id).find((t) => t.url === place?.url);
  deck = shuffle(tracksOf(id).filter((t) => t !== last));
  if (last) start(last, place.time);
  else next();
}

function toggle() {
  if (!track) return;
  if (!audio.paused) audio.pause();
  else if (audio.error) start(track, places[mood].time);
  else resume();
}

function showLogin(message = "") {
  audio.pause();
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
  render();
  return true;
}

for (const card of cards) card.addEventListener("click", () => choose(card.id));
$("play").addEventListener("click", toggle);
$("next").addEventListener("click", next);

audio.addEventListener("ended", next);
audio.addEventListener("play", render);
audio.addEventListener("pause", () => { if (!audio.error) remember(); render(); });
audio.addEventListener("loadedmetadata", () => {
  if (pendingTime) audio.currentTime = pendingTime;
  pendingTime = null;
});
audio.addEventListener("timeupdate", () => {
  if (pendingTime === null && Math.abs(audio.currentTime - (places[mood]?.time ?? 0)) > 5) remember();
});
addEventListener("pagehide", () => { if (!audio.error) remember(); });
audio.addEventListener("playing", () => { failures = 0; notice = ""; render(); });
audio.addEventListener("error", async () => {
  const failed = track;
  failures++;
  // Recharger la liste repère aussi une session expirée ou une coupure réseau.
  const ok = await loadLibrary();
  if (track !== failed) return;
  // D'abord réessayer au même endroit (coupure réseau), puis passer au suivant.
  if (ok && failures === 1) start(failed, places[mood].time);
  else if (ok && failures < MAX_FAILURES) next();
  else {
    audio.pause();
    say("Lecture impossible");
  }
});

if ("mediaSession" in navigator) {
  navigator.mediaSession.setActionHandler("play", toggle);
  navigator.mediaSession.setActionHandler("pause", () => audio.pause());
  navigator.mediaSession.setActionHandler("nexttrack", next);
}

// De nouveaux mp3 ont pu être ajoutés pendant que l'appli était en arrière-plan.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && $("login").hidden) loadLibrary();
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
