// app.js – steg 5: Firebase Authentication og Firestore.
//
// Fila er delt i tre:
//   1. FIREBASE   – oppstart av Firebase.
//   2. DATALAG    – leggTilBestilling, angreBestilling, merkSomGjort, lyttPaBestillinger.
//                   Samme funksjoner som i steg 3, men nå mot Firestore.
//   3. VISNING    – tegner lister og håndterer knapper. Nesten uendret fra steg 3.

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

const ANTALL_SIST_LEVERT = 3; // så mange vises under "Sist levert" hos plukker
const MAKS_I_KO = 5; // så mange vises i køen under "Neste" hos truckfører

// =====================================================================
// 2. DATALAG (Firestore)
// =====================================================================

// Dokumentene i "bestillinger" ser slik ut:
//   { nummer: "643275", status: "ny" | "gjort", opprettet: Timestamp, gjortTid: Timestamp | null }
// Senere kan vi legge til  navn: "Skruer 4x40"  – visningen viser det automatisk.
// (Husk da å legge "navn" til i firestore.rules også.)

// Alle tre returnerer et Promise, så visningen kan vise en feilmelding hvis det feiler.
function leggTilBestilling(nummer) {
  return addDoc(bestillingerRef, {
    nummer,                      // tekst, ikke tall – ledende nuller beholdes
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

// Gjør et Firestore-dokument om til samme form som i steg 3 (med vanlige Date-objekter).
// serverTimestamps: "estimate" gir et anslag på tiden mens serveren ennå ikke har svart,
// ellers ville opprettet/gjortTid vært null rett etter sending og sorteringen feilet.
function tilBestilling(dokument) {
  const data = dokument.data({ serverTimestamps: "estimate" });
  return {
    ...data,
    id: dokument.id,
    opprettet: data.opprettet?.toDate() ?? null,
    gjortTid: data.gjortTid?.toDate() ?? null,
  };
}

// Lytter på to spørringer og slår dem sammen til én liste:
//   A) alle med status "ny"                    – det som venter
//   B) de ANTALL_SIST_LEVERT med nyest gjortTid – "Sist levert"
// B filtrerer ikke på status, bare sorterer på ett felt. Da trenger vi ingen
// sammensatt indeks, OG vi leser bare noen få dokumenter – ikke alle som noen gang er levert.
// (Dokumenter med gjortTid = null havner sist; visningen filtrerer på status uansett.)
function lyttPaBestillinger(fn, vedFeil) {
  let nye = null;
  let leverte = null;

  function send() {
    // Vent til begge har svart minst én gang, så første tegning er komplett.
    if (nye === null || leverte === null) return;
    const samlet = new Map();
    leverte.forEach((b) => samlet.set(b.id, b));
    nye.forEach((b) => samlet.set(b.id, b)); // "ny"-spørringen er fasit for ventende
    fn([...samlet.values()]);
  }

  const stoppA = onSnapshot(
    query(bestillingerRef, where("status", "==", "ny")),
    (snap) => { nye = snap.docs.map(tilBestilling); send(); },
    vedFeil
  );
  const stoppB = onSnapshot(
    query(bestillingerRef, orderBy("gjortTid", "desc"), limit(ANTALL_SIST_LEVERT)),
    (snap) => { leverte = snap.docs.map(tilBestilling); send(); },
    vedFeil
  );

  // Returnerer "slutt å lytte" for begge.
  return () => { stoppA(); stoppB(); };
}

// =====================================================================
// 3. VISNING
// =====================================================================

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
const koTittel = document.getElementById("truck-ko-tittel");
const lister = {
  plukkerVentende: document.getElementById("plukker-ventende"),
  plukkerLevert: document.getElementById("plukker-levert"),
  truckNeste: document.getElementById("truck-neste"),
  truckKo: document.getElementById("truck-ko"),
};

// ---------- Skjermbytting ----------

function visSkjerm(navn) {
  for (const [nokkel, element] of Object.entries(skjermer)) {
    element.hidden = nokkel !== navn;
  }
  // Tegn listene på nytt hver gang en skjerm vises, så de aldri kan være utdaterte.
  if (navn !== "login") tegnAlt(sisteData);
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

function visMelding(tekst, type) {
  bestillMelding.textContent = tekst;
  bestillMelding.className = type; // "ok" eller "feil" – styles i CSS
}

// Feil fra databasen (f.eks. manglende regler eller nett) vises øverst på siden.
function visFeil(tekst) {
  feilBanner.textContent = tekst;
  feilBanner.hidden = !tekst;
}

function databaseFeil(err) {
  console.error(err);
  if (err.code === "permission-denied") {
    visFeil("Ingen tilgang til databasen. Er firestore.rules lagt inn?");
  } else {
    visFeil("Noe gikk galt: " + (err.code || err.message));
  }
}

// Lager én rad (<li>) i en liste. Bruker bare textContent, aldri innerHTML,
// så det brukeren skriver aldri kan tolkes som HTML.
function lagRad(bestilling, tidTekst, knapp) {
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

  if (knapp) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = knapp.klasse;
    btn.textContent = knapp.tekst;
    btn.addEventListener("click", () => {
      btn.disabled = true; // hindrer dobbelttrykk mens vi venter på databasen
      knapp.vedTrykk(bestilling.id).catch((err) => {
        btn.disabled = false;
        databaseFeil(err);
      });
    });
    li.append(btn);
  }

  return li;
}

// ---------- Lyd og blink for truckfører ----------

// Nettlesere tillater bare lyd etter at brukeren har trykket på noe.
// Vi "låser opp" lyden ved første trykk/tast – også når man er husket som innlogget.
let lydKontekst = null;

function lasOppLyd() {
  if (!lydKontekst) lydKontekst = new AudioContext();
  if (lydKontekst.state === "suspended") lydKontekst.resume();
}
document.addEventListener("pointerdown", lasOppLyd);
document.addEventListener("keydown", lasOppLyd);

// Truckfører, ny bestilling: to bjelletoner som går litt opp (A5 → E6) og klinger ut.
// Laget direkte i nettleseren – ingen lydfil trengs.
function spillPling() {
  if (!lydKontekst) return;
  const na = lydKontekst.currentTime;
  pling(880, na);          // A5
  pling(1318.5, na + 0.13); // E6, litt etter
}

// Plukker, kvittering på sendt: én kort, lys tone – lett å skille fra truckens lyd.
function spillKvittering() {
  if (!lydKontekst) return;
  pling(1568, lydKontekst.currentTime, 0.5); // G6, kort
}

// Plukker, bestilling levert: tre raske toner oppover (C6 → E6 → G6) – en "ferdig!"-lyd.
function spillLevert() {
  if (!lydKontekst) return;
  const na = lydKontekst.currentTime;
  pling(1046.5, na, 0.9);        // C6
  pling(1318.5, na + 0.1, 0.9);  // E6
  pling(1568, na + 0.2, 0.9);    // G6
}

// Én bjelletone: rask start, myk utklinging (i sekunder). En svak overtone gir "bjelle"-klang.
function pling(frekvens, tid, utklinging = 1.2) {
  const volum = lydKontekst.createGain();
  volum.gain.setValueAtTime(0.0001, tid);
  volum.gain.exponentialRampToValueAtTime(0.3, tid + 0.01);      // myk start, ikke klikk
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

// Husker hvilke bestillinger vi har sett, så vi vet hva som er NYTT.
let kjenteIder = null; // null = vi har ikke tegnet noe ennå

// Alle bestillinger vi har sett som ventende i denne økten. Brukes til å oppdage at
// en av dem er levert. (Ventende og levert kommer fra to ulike lyttere og kan komme
// i vilkårlig rekkefølge, så vi kan ikke bare sammenligne med forrige tegning.)
const harVentet = new Set();

// Siste data vi fikk fra datalaget, så vi kan tegne på nytt når en skjerm vises.
let sisteData = [];

// ---------- Tegning ----------

// Kalles ved hver endring i data. Tegner alle fire listene på nytt.
function tegnAlt(alle) {
  sisteData = alle;
  visFeil(""); // fikk vi data, virker forbindelsen

  // Sortering skjer her på klienten – da slipper vi sammensatte indekser i Firestore.
  const ventende = alle
    .filter((b) => b.status === "ny")
    .sort((a, b) => a.opprettet - b.opprettet); // eldste først

  const levert = alle
    .filter((b) => b.status === "gjort")
    .sort((a, b) => b.gjortTid - a.gjortTid) // nyeste først
    .slice(0, ANTALL_SIST_LEVERT);

  // Finn bestillinger som ikke fantes forrige gang.
  const nyeIder = kjenteIder ? ventende.filter((b) => !kjenteIder.has(b.id)).map((b) => b.id) : [];
  kjenteIder = new Set(ventende.map((b) => b.id));

  // Finn bestillinger vi har sett som ventende, og som nå er levert (truckfører trykket Gjort).
  // En angret bestilling havner aldri i "levert", så den gir ingen lyd.
  ventende.forEach((b) => harVentet.add(b.id));
  const nyLevertIder = levert.filter((b) => harVentet.has(b.id)).map((b) => b.id);
  nyLevertIder.forEach((id) => harVentet.delete(id)); // varsle bare én gang

  // Plukker: ventende med Angre
  lister.plukkerVentende.replaceChildren(
    ...ventende.map((b) =>
      lagRad(b, "Bestilt " + klokkeslett(b.opprettet), {
        tekst: "Angre",
        klasse: "knapp-angre",
        vedTrykk: angreBestilling,
      })
    )
  );

  // Truck: den ELDSTE er i fokus ("Neste"), resten vises kompakt i en kø.
  const blinkHvisNy = (li, b) => {
    if (nyeIder.includes(b.id)) li.classList.add("blink");
    return li;
  };
  const [neste, ...ko] = ventende;

  lister.truckNeste.replaceChildren(
    ...(neste
      ? [blinkHvisNy(
          lagRad(neste, "Bestilt " + klokkeslett(neste.opprettet) + " · " + ventetid(neste.opprettet), {
            tekst: "Gjort",
            klasse: "knapp-hoved",
            vedTrykk: merkSomGjort,
          }),
          neste
        )]
      : [])
  );

  // Køen: kompakte rader uten knapp, maks MAKS_I_KO, deretter "+ N flere".
  const koRader = ko.slice(0, MAKS_I_KO).map((b) => blinkHvisNy(lagRad(b, klokkeslett(b.opprettet)), b));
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

  // Sist levert – bare hos plukker (kvittering på at varen er fylt på)
  // Nylig leverte blinker, så plukker ser hvilken som ble gjort.
  lister.plukkerLevert.replaceChildren(
    ...levert.map((b) => {
      const li = lagRad(b, "Levert " + klokkeslett(b.gjortTid));
      if (nyLevertIder.includes(b.id)) li.classList.add("blink");
      return li;
    })
  );

  // Lyd bare på skjermen den gjelder.
  if (nyeIder.length > 0 && aktivSkjerm() === "truck") spillPling();
  if (nyLevertIder.length > 0 && aktivSkjerm() === "plukker") spillLevert();
}

// Tegn truckskjermen på nytt hvert 30. sekund, så "venter X min" holder seg oppdatert.
setInterval(() => {
  if (aktivSkjerm() === "truck") tegnAlt(sisteData);
}, 30000);

// ---------- Innlogging ----------

// Holder "slutt å lytte"-funksjonen mens noen er innlogget.
let stoppLytting = null;

// Firebase husker innloggingen (også etter F5). Denne kalles ved oppstart,
// ved innlogging og ved utlogging – og bestemmer hvilken skjerm som vises.
onAuthStateChanged(auth, (bruker) => {
  if (stoppLytting) {
    stoppLytting();
    stoppLytting = null;
  }

  // Finn rollen ut fra e-posten til kontoen.
  const rolle = Object.keys(BRUKERE).find((r) => BRUKERE[r] === bruker?.email);

  if (!rolle) {
    // Ikke innlogget (eller ukjent konto): tilbake til innlogging, tøm alt.
    sisteData = [];
    kjenteIder = null;
    harVentet.clear();
    tegnAlt([]);
    visFeil("");
    visSkjerm("login");
    if (bruker) signOut(auth); // ukjent konto skal ikke få bli innlogget
    return;
  }

  kjenteIder = null; // første data etter innlogging skal ikke pipe
  harVentet.clear();
  stoppLytting = lyttPaBestillinger(tegnAlt, databaseFeil);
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

// Enter i feltet eller trykk på Send.
document.getElementById("bestill-skjema").addEventListener("submit", (e) => {
  e.preventDefault();
  const nummer = varenummerFelt.value.trim(); // fjern mellomrom før og etter
  varenummerFelt.focus(); // klar for neste, uansett utfall

  if (nummer === "") return; // tomt felt: ingenting skjer

  if (!/^\d+$/.test(nummer)) {
    visMelding("Bare tall i varenummeret", "feil");
    return; // feltet beholdes så plukker kan rette det
  }

  // Venter samme nummer allerede hos truckfører? Da sender vi det ikke en gang til.
  if (sisteData.some((b) => b.status === "ny" && b.nummer === nummer)) {
    visMelding(nummer + " er allerede bestilt", "feil");
    varenummerFelt.value = ""; // klar for neste
    return;
  }

  // Firestore viser bestillingen lokalt med en gang og sender den i bakgrunnen.
  // Vi venter derfor ikke på svar før vi gir kvittering – bare hvis det feiler.
  leggTilBestilling(nummer).catch((err) => {
    visMelding("✗ Ikke sendt " + nummer, "feil");
    databaseFeil(err);
  });
  visMelding("✓ Sendt " + nummer, "ok");
  spillKvittering(); // lydkvittering til plukker
  varenummerFelt.value = "";
});
