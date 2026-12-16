// app.js – all logikk for Lagerbestilling.
//
// Appen er én side med tre skjermer: innlogging, plukker og truckfører.
// Plukker sender varenumre, truckfører ser dem live og trykker Gjort.
//
// Fila er delt i fire deler:
//   1. FIREBASE   – oppstart.
//   2. DATALAG    – det eneste som snakker med Firestore:
//                   leggTilBestilling, angreBestilling, merkSomGjort, avvisBestilling,
//                   lyttPaBestillinger.
//   3. VISNING    – tegner skjermene, viser meldinger og spiller lyd.
//   4. HENDELSER  – innlogging, utlogging og sending.
//
// Dataflyt:
//   Firestore → lyttPaBestillinger → nyeData() → oppdagEndringer / tegnPlukker / tegnTruck
//   Knapper   → datalaget → Firestore → (tilbake samme vei som over)

// Firebase hentes rett fra Googles CDN – ingen npm, ingen byggesteg.
// Alle tre filene MÅ ha samme versjonsnummer.
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  addDoc,
  deleteDoc,
  updateDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js";

import { firebaseConfig, BRUKERE } from "./config.js";

// =====================================================================
// 1. FIREBASE
// =====================================================================

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const bestillingerRef = collection(db, "bestillinger");

// Varenumre er alltid 8 siffer. Sjekkes også i firestore.rules. Feltet i index.html
// slipper med vilje inn flere tegn, så et ekstra siffer gir feilmelding i stedet for
// å bli kuttet bort i stillhet.
const VARENUMMER_LENGDE = 8;
const ANTALL_SIST_LEVERT = 3; // så mange vises under "Sist levert" hos plukker
const MAKS_I_KO = 5;          // så mange vises i køen under "Neste" hos truckfører
const TREG_SENDING_MS = 3000; // etter så lang tid uten svar sier vi "venter på nett"

// =====================================================================
// 2. DATALAG (Firestore)
// =====================================================================

// Dokumentene i "bestillinger" ser slik ut:
//   { nummer: "643275", status: "ny" | "gjort" | "avvist", opprettet: Timestamp, gjortTid: Timestamp | null }
// gjortTid = når truckfører behandlet bestillingen (enten Gjort eller Avvis).
// Senere kan vi legge til  navn: "Skruer 4x40"  – visningen viser det automatisk.
// (Husk da å legge "navn" til i firestore.rules også.)
//
// Skrivefunksjonene returnerer et Promise som blir ferdig først når SERVEREN har lagret
// endringen. Uten nett venter det til nettet er tilbake.

function leggTilBestilling(nummer) {
  return addDoc(bestillingerRef, {
    nummer,                       // tekst, ikke tall – ledende nuller beholdes
    status: "ny",
    opprettet: serverTimestamp(), // serverens klokke, ikke nettbrettets
    gjortTid: null,
  });
}

function angreBestilling(id) {
  // Regelen "bare hvis status er ny" håndheves av firestore.rules.
  return deleteDoc(doc(db, "bestillinger", id));
}

function merkSomGjort(id) {
  return updateDoc(doc(db, "bestillinger", id), {
    status: "gjort",
    gjortTid: serverTimestamp(),
  });
}

// Truckfører avviser en feil bestilling. Den slettes ikke, så plukker får se at
// den ble avvist. gjortTid brukes som "behandlet tid" også her, så avviste havner
// i samme "Sist levert"-spørring uten ekstra indeks.
function avvisBestilling(id) {
  return updateDoc(doc(db, "bestillinger", id), {
    status: "avvist",
    gjortTid: serverTimestamp(),
  });
}

// Gjør et Firestore-dokument om til et vanlig objekt med Date-objekter.
// - serverTimestamps: "estimate" gir et anslag på tiden mens serveren ennå ikke har svart,
//   ellers ville opprettet/gjortTid vært null rett etter sending og sorteringen feilet.
// - ikkeLagret er true så lenge endringen bare finnes lokalt (f.eks. uten nett).
function tilBestilling(dokument) {
  const data = dokument.data({ serverTimestamps: "estimate" });
  return {
    ...data,
    id: dokument.id,
    opprettet: data.opprettet?.toDate() ?? null,
    gjortTid: data.gjortTid?.toDate() ?? null,
    ikkeLagret: dokument.metadata.hasPendingWrites,
  };
}

// Lytter på to spørringer og slår dem sammen til én liste:
//   A) alle med status "ny"                       – det som venter
//   B) de ANTALL_SIST_LEVERT med nyest gjortTid   – "Sist levert"
// B filtrerer ikke på status, bare sorterer på ett felt. Da trenger vi ingen sammensatt
// indeks, og vi leser bare noen få dokumenter – ikke alle som noen gang er levert.
// (Dokumenter med gjortTid = null havner sist; visningen filtrerer på status uansett.)
//
// vedData(liste, { fraCache }) kalles ved hver endring. fraCache = true betyr at
// dataene ikke er bekreftet av serveren – vi har mistet kontakten.
function lyttPaBestillinger(vedData, vedFeil) {
  let nye = null;
  let leverte = null;
  let nyeFraCache = false;
  let leverteFraCache = false;

  function send() {
    // Vent til begge har svart minst én gang, så første tegning er komplett.
    if (nye === null || leverte === null) return;
    const samlet = new Map();
    leverte.forEach((b) => samlet.set(b.id, b));
    nye.forEach((b) => samlet.set(b.id, b)); // "ny"-spørringen er fasit for ventende
    vedData([...samlet.values()], { fraCache: nyeFraCache || leverteFraCache });
  }

  // includeMetadataChanges: gi beskjed også når bare "lagret / ikke lagret" eller
  // "kontakt / ikke kontakt" endrer seg. Det koster ingen ekstra lesinger.
  const valg = { includeMetadataChanges: true };

  const stoppA = onSnapshot(
    query(bestillingerRef, where("status", "==", "ny")),
    valg,
    (snap) => {
      nye = snap.docs.map(tilBestilling);
      nyeFraCache = snap.metadata.fromCache;
      send();
    },
    vedFeil
  );
  const stoppB = onSnapshot(
    query(bestillingerRef, orderBy("gjortTid", "desc"), limit(ANTALL_SIST_LEVERT)),
    valg,
    (snap) => {
      leverte = snap.docs.map(tilBestilling);
      leverteFraCache = snap.metadata.fromCache;
      send();
    },
    vedFeil
  );

  // Returnerer "slutt å lytte" for begge.
  return () => {
    stoppA();
    stoppB();
  };
}

// =====================================================================
// 3. VISNING
// =====================================================================

// ---------- Elementer ----------

const skjermer = {
  login: document.getElementById("login-skjerm"),
  plukker: document.getElementById("plukker-skjerm"),
  truck: document.getElementById("truck-skjerm"),
};

const varenummerFelt = document.getElementById("varenummer");
const bestillMelding = document.getElementById("bestill-melding");
const passordFelt = document.getElementById("passord");
const loginFeil = document.getElementById("login-feil");
const loginKnapp = document.querySelector("#login-skjema button[type='submit']");
const feilBanner = document.getElementById("feil-banner");
const feilTekst = document.getElementById("feil-tekst");
const feilLukk = document.getElementById("feil-lukk");
const koTittel = document.getElementById("truck-ko-tittel");
const lister = {
  plukkerVentende: document.getElementById("plukker-ventende"),
  plukkerLevert: document.getElementById("plukker-levert"),
  truckNeste: document.getElementById("truck-neste"),
  truckKo: document.getElementById("truck-ko"),
};

// ---------- Tilstand ----------

// "Slutt å lytte"-funksjonen mens noen er innlogget (null = ikke innlogget).
let stoppLytting = null;

// Siste data fra datalaget, så vi kan tegne på nytt uten å vente på databasen.
let sisteData = [];

// Id-er som ventet ved forrige oppdatering. null = ingen data ennå (første
// oppdatering etter innlogging skal ikke regnes som "nytt").
let kjenteVentende = null;

// Alle id-er vi har sett som ventende i denne økten. Brukes til å oppdage at en av
// dem er levert. Ventende og levert kommer fra to ulike lyttere og kan komme i
// vilkårlig rekkefølge, så vi kan ikke bare sammenligne med forrige oppdatering.
const harVentet = new Set();

// ---------- Skjermbytting ----------

function visSkjerm(navn) {
  for (const [nokkel, element] of Object.entries(skjermer)) {
    element.hidden = nokkel !== navn;
  }
  if (navn !== "login") tegnPaNytt();
  if (navn === "plukker") varenummerFelt.focus();
}

function aktivSkjerm() {
  return Object.keys(skjermer).find((navn) => !skjermer[navn].hidden);
}

// ---------- Hjelpere ----------

function klokkeslett(dato) {
  return dato ? dato.toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" }) : "";
}

// Hvor lenge noe har ventet, f.eks. "venter 12 min" eller "venter 1 t 5 min".
function ventetid(dato) {
  if (!dato) return "";
  const min = Math.floor((Date.now() - dato) / 60000);
  if (min < 1) return "akkurat nå";
  if (min < 60) return "venter " + min + " min";
  return "venter " + Math.floor(min / 60) + " t " + (min % 60) + " min";
}

// Melding under varenummerfeltet. type: "ok", "venter" eller "feil" (styles i CSS).
function visMelding(tekst, type) {
  bestillMelding.textContent = tekst;
  bestillMelding.className = type;
}

// ---------- Banner øverst: tilkobling og feil ----------

// To slags problemer kan vises i banneret:
//   tilkobling – ingen kontakt med serveren. Forsvinner AV SEG SELV når kontakten er tilbake.
//   feil       – noe ble avvist (f.eks. manglende tilgang). Blir stående til noen trykker OK,
//                så ingen går glipp av den.
// Feil vises foran tilkobling, fordi den krever at noen gjør noe.
const problemer = { tilkobling: "", feil: "" };

function oppdaterBanner() {
  const tekst = problemer.feil || problemer.tilkobling;
  feilTekst.textContent = tekst;
  feilLukk.hidden = !problemer.feil;
  feilBanner.hidden = !tekst;
}

function visFeil(tekst) {
  problemer.feil = tekst;
  oppdaterBanner();
}

function visTilkobling(harKontakt) {
  problemer.tilkobling = harKontakt
    ? ""
    : "Ingen kontakt med serveren – endringer sendes når nettet er tilbake";
  oppdaterBanner();
}

feilLukk.addEventListener("click", () => visFeil(""));

// Har vi kontakt? Vi spør både nettleseren (oppdager at wifi er borte med en gang)
// og Firestore (oppdager også at wifi er tilkoblet, men uten internett).
let dataFraCache = false;

function oppdaterTilkobling() {
  const innlogget = stoppLytting !== null;
  visTilkobling(!innlogget || (navigator.onLine && !dataFraCache));
}

window.addEventListener("online", oppdaterTilkobling);
window.addEventListener("offline", oppdaterTilkobling);

function databaseFeil(err) {
  console.error(err);
  if (err.code === "permission-denied") {
    visFeil("Ingen tilgang til databasen. Logg ut og inn igjen.");
  } else {
    visFeil("Noe gikk galt (" + (err.code || err.message) + "). Prøv igjen.");
  }
}

// ---------- Rader i listene ----------

// Hvor lenge en knapp med bekreftelse venter på andre trykk før den går tilbake.
const BEKREFT_MS = 3000;

// Lager én knapp for en rad.
//   knapp = { tekst, klasse, vedTrykk(id), bekreftTekst? }
// Med bekreftTekst må man trykke to ganger: første trykk viser bekreftTekst,
// andre trykk (innen BEKREFT_MS) utfører handlingen. Hindrer uhell med hansker.
function lagKnapp(knapp, id) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = knapp.klasse;
  btn.textContent = knapp.tekst;

  let tilbakeTimer = null;
  btn.addEventListener("click", () => {
    if (knapp.bekreftTekst && !btn.classList.contains("bekreft")) {
      btn.classList.add("bekreft");
      btn.textContent = knapp.bekreftTekst;
      tilbakeTimer = setTimeout(() => {
        btn.classList.remove("bekreft");
        btn.textContent = knapp.tekst;
      }, BEKREFT_MS);
      return;
    }
    clearTimeout(tilbakeTimer);
    btn.disabled = true; // hindrer dobbelttrykk
    knapp.vedTrykk(id).catch((err) => {
      btn.disabled = false;
      databaseFeil(err);
    });
  });
  return btn;
}

// Lager én rad (<li>). Bruker bare textContent, aldri innerHTML,
// så det brukeren skriver aldri kan tolkes som HTML.
//   knapper = liste med knapper, se lagKnapp (kan være tom)
function lagRad(bestilling, tidTekst, knapper = []) {
  const li = document.createElement("li");
  li.dataset.id = bestilling.id;

  const info = document.createElement("div");
  info.className = "info";

  const nummer = document.createElement("span");
  nummer.className = "nummer";
  nummer.textContent = bestilling.nummer;
  info.append(nummer);

  // Klar for varenavn senere: vises bare hvis feltet finnes.
  if (bestilling.navn) {
    const navn = document.createElement("span");
    navn.className = "navn";
    navn.textContent = bestilling.navn;
    info.append(navn);
  }

  const tid = document.createElement("span");
  tid.className = "tid";
  tid.textContent = tidTekst;
  info.append(tid);

  li.append(info);

  if (knapper.length > 0) {
    const gruppe = document.createElement("div");
    gruppe.className = "knapper";
    gruppe.append(...knapper.map((k) => lagKnapp(k, bestilling.id)));
    li.append(gruppe);
  }

  return li;
}

// Legger på blink-klassen hvis id-en er i settet.
function blinkHvis(li, id, ider) {
  if (ider.has(id)) li.classList.add("blink");
  return li;
}

// ---------- Lyd ----------

// Nettlesere tillater bare lyd etter at brukeren har trykket på noe.
// Vi "låser opp" lyden ved første trykk/tast – også når man er husket som innlogget.
let lydKontekst = null;

function lasOppLyd() {
  if (!lydKontekst) lydKontekst = new AudioContext();
  if (lydKontekst.state === "suspended") lydKontekst.resume();
}
document.addEventListener("pointerdown", lasOppLyd);
document.addEventListener("keydown", lasOppLyd);

// Truckfører, ny bestilling: to bjelletoner som går litt opp (A5 → E6).
function spillPling() {
  if (!lydKontekst) return;
  const na = lydKontekst.currentTime;
  pling(880, na);           // A5
  pling(1318.5, na + 0.13); // E6, litt etter
}

// Plukker, bestilling sendt: én kort, lys tone.
function spillKvittering() {
  if (!lydKontekst) return;
  pling(1568, lydKontekst.currentTime, 0.5); // G6, kort
}

// Plukker, bestilling levert: tre raske toner oppover (C6 → E6 → G6).
function spillLevert() {
  if (!lydKontekst) return;
  const na = lydKontekst.currentTime;
  pling(1046.5, na, 0.9);       // C6
  pling(1318.5, na + 0.1, 0.9); // E6
  pling(1568, na + 0.2, 0.9);   // G6
}

// Plukker, bestilling avvist: to dype toner nedover (E5 → C5) – "noe er feil", men rolig.
function spillAvvist() {
  if (!lydKontekst) return;
  const na = lydKontekst.currentTime;
  pling(659.3, na, 0.8);        // E5
  pling(523.3, na + 0.18, 1.0); // C5
}

// Én bjelletone: rask start, myk utklinging (i sekunder). En svak overtone gir bjelleklang.
function pling(frekvens, tid, utklinging = 1.2) {
  const volum = lydKontekst.createGain();
  volum.gain.setValueAtTime(0.0001, tid);
  volum.gain.exponentialRampToValueAtTime(0.3, tid + 0.01);          // myk start, ikke klikk
  volum.gain.exponentialRampToValueAtTime(0.0001, tid + utklinging); // klinger ut
  volum.connect(lydKontekst.destination);

  // Grunntone + svak overtone (2,76 × frekvensen er typisk for bjeller)
  [[1, 1], [2.76, 0.12]].forEach(([gange, styrke]) => {
    const osc = lydKontekst.createOscillator();
    const del = lydKontekst.createGain();
    osc.type = "sine";
    osc.frequency.value = frekvens * gange;
    del.gain.value = styrke;
    osc.connect(del).connect(volum);
    osc.start(tid);
    osc.stop(tid + utklinging);
  });
}

// ---------- Fra data til skjerm ----------

// Deler alle bestillinger i
//   ventende  – status "ny", eldste først
//   behandlet – status "gjort" eller "avvist", nyeste først (vises som "Sist levert")
// Sorteringen skjer her på klienten – da slipper vi sammensatte indekser i Firestore.
function sorter(alle) {
  const ventende = alle
    .filter((b) => b.status === "ny")
    .sort((a, b) => a.opprettet - b.opprettet);

  const behandlet = alle
    .filter((b) => b.status === "gjort" || b.status === "avvist")
    .sort((a, b) => b.gjortTid - a.gjortTid)
    .slice(0, ANTALL_SIST_LEVERT);

  return { ventende, behandlet };
}

// Sammenligner med det vi har sett før, og finner
//   nye           – bestillinger som har kommet til siden sist (truckfører skal varsles)
//   nyBehandlet   – bestillinger vi har sett vente, og som nå er gjort eller avvist
//                   (plukker skal varsles)
// En angret bestilling blir slettet og havner aldri i "behandlet", så den gir ikke varsel.
function oppdagEndringer(ventende, behandlet) {
  const nye = new Set(
    kjenteVentende ? ventende.filter((b) => !kjenteVentende.has(b.id)).map((b) => b.id) : []
  );
  kjenteVentende = new Set(ventende.map((b) => b.id));

  ventende.forEach((b) => harVentet.add(b.id));
  const nyBehandlet = behandlet.filter((b) => harVentet.has(b.id));
  nyBehandlet.forEach((b) => harVentet.delete(b.id)); // varsle bare én gang

  return { nye, nyBehandlet };
}

// Plukker: mine ventende (med Angre) og sist levert / avvist.
function tegnPlukker(ventende, behandlet, nyBehandlet = []) {
  lister.plukkerVentende.replaceChildren(
    ...ventende.map((b) => {
      // Ikke bekreftet av serveren ennå: si det tydelig, så plukker ikke tror den er sendt.
      const tidTekst = b.ikkeLagret ? "⏳ Venter på nett" : "Bestilt " + klokkeslett(b.opprettet);
      const li = lagRad(b, tidTekst, [
        { tekst: "Angre", klasse: "knapp-angre", vedTrykk: angreBestilling },
      ]);
      li.classList.toggle("ikke-lagret", b.ikkeLagret);
      return li;
    })
  );

  const blinkIder = new Set(nyBehandlet.map((b) => b.id));
  lister.plukkerLevert.replaceChildren(
    ...behandlet.map((b) => {
      const avvist = b.status === "avvist";
      const tekst = (avvist ? "✗ Avvist " : "Levert ") + klokkeslett(b.gjortTid);
      const li = blinkHvis(lagRad(b, tekst), b.id, blinkIder);
      li.classList.toggle("avvist", avvist);
      return li;
    })
  );
}

// Truckfører: den ELDSTE i fokus ("Neste"), resten kompakt i en kø.
function tegnTruck(ventende, nye = new Set()) {
  const [neste, ...ko] = ventende;

  lister.truckNeste.replaceChildren(
    ...(neste
      ? [
          blinkHvis(
            lagRad(neste, "Bestilt " + klokkeslett(neste.opprettet) + " · " + ventetid(neste.opprettet), [
              // Avvis til venstre, hovedknappen til høyre (vanlig plassering på nettbrett).
              // Avvis krever to trykk, så den ikke trykkes ved et uhell.
              {
                tekst: "Avvis",
                klasse: "knapp-avvis",
                bekreftTekst: "Trykk igjen",
                vedTrykk: avvisBestilling,
              },
              { tekst: "Gjort", klasse: "knapp-hoved", vedTrykk: merkSomGjort },
            ]),
            neste.id,
            nye
          ),
        ]
      : [])
  );

  // Køen: kompakte rader uten knapp, maks MAKS_I_KO, deretter "+ N flere".
  const koRader = ko
    .slice(0, MAKS_I_KO)
    .map((b) => blinkHvis(lagRad(b, klokkeslett(b.opprettet)), b.id, nye));
  if (ko.length > MAKS_I_KO) {
    const flere = document.createElement("li");
    flere.className = "flere";
    flere.textContent = "+ " + (ko.length - MAKS_I_KO) + " flere";
    koRader.push(flere);
  }
  lister.truckKo.replaceChildren(...koRader);
  koTittel.textContent = "I kø (" + ko.length + ")";
  koTittel.hidden = ko.length === 0;
  lister.truckKo.hidden = ko.length === 0;
}

// Kalles av datalaget ved hver endring: lagre, finn hva som er nytt, tegn, varsle.
function nyeData(alle, { fraCache }) {
  sisteData = alle;
  dataFraCache = fraCache;
  oppdaterTilkobling();

  const { ventende, behandlet } = sorter(alle);
  const { nye, nyBehandlet } = oppdagEndringer(ventende, behandlet);

  tegnPlukker(ventende, behandlet, nyBehandlet);
  tegnTruck(ventende, nye);

  // Lyd bare på skjermen den gjelder. Avvist har egen lyd, så plukker hører forskjell.
  if (nye.size > 0 && aktivSkjerm() === "truck") spillPling();
  if (nyBehandlet.length > 0 && aktivSkjerm() === "plukker") {
    if (nyBehandlet.some((b) => b.status === "avvist")) spillAvvist();
    else spillLevert();
  }
}

// Tegner på nytt fra lagrede data, uten å lete etter endringer eller spille lyd.
// Brukes når en skjerm vises, og for å holde "venter X min" oppdatert.
function tegnPaNytt() {
  const { ventende, behandlet } = sorter(sisteData);
  tegnPlukker(ventende, behandlet);
  tegnTruck(ventende);
}

setInterval(() => {
  if (aktivSkjerm() === "truck") tegnPaNytt();
}, 30000);

// =====================================================================
// 4. HENDELSER
// =====================================================================

// ---------- Innlogging og utlogging ----------

// Nullstiller alt som hører til én innlogging.
function nullstillOkt() {
  sisteData = [];
  kjenteVentende = null; // første data etter innlogging skal ikke varsle
  harVentet.clear();
  dataFraCache = false;
  problemer.feil = "";
  problemer.tilkobling = "";
  oppdaterBanner();
}

// Firebase husker innloggingen (også etter F5). Denne kalles ved oppstart,
// ved innlogging og ved utlogging – og bestemmer hvilken skjerm som vises.
onAuthStateChanged(auth, (bruker) => {
  if (stoppLytting) {
    stoppLytting();
    stoppLytting = null;
  }
  nullstillOkt();

  // Finn rollen ut fra e-posten til kontoen.
  const rolle = Object.keys(BRUKERE).find((r) => BRUKERE[r] === bruker?.email);

  if (!rolle) {
    // Ikke innlogget (eller ukjent konto): tilbake til innlogging.
    tegnPaNytt(); // tømmer listene
    visSkjerm("login");
    if (bruker) signOut(auth); // ukjent konto skal ikke få bli innlogget
    return;
  }

  stoppLytting = lyttPaBestillinger(nyeData, databaseFeil);
  visSkjerm(rolle);
});

document.getElementById("login-skjema").addEventListener("submit", async (e) => {
  e.preventDefault();
  const rolle = document.querySelector('input[name="rolle"]:checked').value;

  loginFeil.textContent = "";
  loginKnapp.disabled = true;
  try {
    await signInWithEmailAndPassword(auth, BRUKERE[rolle], passordFelt.value);
    passordFelt.value = "";
    // onAuthStateChanged over tar seg av resten.
  } catch (err) {
    console.error(err);
    loginFeil.textContent =
      err.code === "auth/network-request-failed" ? "Ingen nettforbindelse"
      : err.code === "auth/too-many-requests" ? "For mange forsøk – vent litt"
      : "Feil passord";
  } finally {
    loginKnapp.disabled = false;
  }
});

document.querySelectorAll(".logg-ut").forEach((knapp) => {
  knapp.addEventListener("click", () => {
    varenummerFelt.value = "";
    visMelding("", "");
    signOut(auth); // onAuthStateChanged viser innloggingen
  });
});

// ---------- Sending ----------

// Teller sendinger, så et sent svar på en gammel sending ikke overskriver
// meldingen om en nyere.
let sisteSending = 0;

// Enter i feltet eller trykk på Send.
document.getElementById("bestill-skjema").addEventListener("submit", (e) => {
  e.preventDefault();
  const nummer = varenummerFelt.value.trim(); // fjern mellomrom før og etter
  varenummerFelt.focus(); // klar for neste, uansett utfall

  if (nummer === "") return; // tomt felt: ingenting skjer

  // Varenummeret er alltid nøyaktig VARENUMMER_LENGDE siffer. Feltet beholdes ved feil,
  // så plukker kan rette det i stedet for å taste alt på nytt.
  if (!/^\d+$/.test(nummer)) {
    visMelding("Bare tall i varenummeret", "feil");
    return;
  }
  if (nummer.length !== VARENUMMER_LENGDE) {
    visMelding(
      "Varenummeret må ha " + VARENUMMER_LENGDE + " siffer (du skrev " + nummer.length + ")",
      "feil"
    );
    return;
  }

  // Venter samme nummer allerede hos truckfører? Da sender vi det ikke en gang til.
  if (sisteData.some((b) => b.status === "ny" && b.nummer === nummer)) {
    visMelding(nummer + " er allerede bestilt", "feil");
    varenummerFelt.value = "";
    return;
  }

  varenummerFelt.value = "";
  const denne = ++sisteSending;
  const erSiste = () => denne === sisteSending;

  // "✓ Sendt" vises først når SERVEREN har lagret bestillingen. Til da står det
  // "Sender …", og etter TREG_SENDING_MS at den venter på nett.
  visMelding("⏳ Sender " + nummer + " …", "venter");
  const tregTimer = setTimeout(() => {
    if (erSiste()) visMelding("⏳ " + nummer + " venter på nett – sendes automatisk", "venter");
  }, TREG_SENDING_MS);

  leggTilBestilling(nummer)
    .then(() => {
      if (erSiste()) visMelding("✓ Sendt " + nummer, "ok");
      spillKvittering();
    })
    .catch((err) => {
      if (erSiste()) visMelding("✗ Ikke sendt " + nummer, "feil");
      databaseFeil(err);
    })
    .finally(() => clearTimeout(tregTimer));
});
