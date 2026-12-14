// app.js – steg 3: hele flyten med en lokal array i stedet for database.
//
// Fila er delt i to:
//   1. DATALAG    – lagrer bestillinger. Byttes ut med Firestore i steg 5.
//   2. VISNING    – tegner lister, håndterer knapper. Blir stående som den er.
// Visningen snakker bare med datalaget gjennom fire funksjoner:
//   leggTilBestilling, angreBestilling, merkSomGjort, lyttPaBestillinger
// Så lenge de fire beholder samme "form", merker resten av koden ikke byttet.

// =====================================================================
// 1. DATALAG (lokal versjon)
// =====================================================================

// Hver bestilling ser slik ut (samme felt som i Firestore senere):
//   { id, nummer: "643275", status: "ny" | "gjort", opprettet: Date, gjortTid: Date | null }
// Senere kan vi legge til  navn: "Skruer 4x40"  – visningen viser det automatisk hvis det finnes.
const bestillinger = [];
let nesteId = 1;
const lyttere = [];

// Kalles etter hver endring: gir alle lyttere en fersk kopi av lista.
// Dette etterligner Firestores onSnapshot, som også kaller deg ved hver endring.
function varsleLyttere() {
  const kopi = bestillinger.map((b) => ({ ...b }));
  lyttere.forEach((fn) => fn(kopi));
}

function leggTilBestilling(nummer) {
  bestillinger.push({
    id: String(nesteId++),
    nummer,               // lagres som tekst, ikke tall – ledende nuller beholdes
    status: "ny",
    opprettet: new Date(), // i Firestore: serverTimestamp()
    gjortTid: null,
  });
  varsleLyttere();
}

// Angre = slette, men bare mens den fortsatt er "ny" (samme regel som i firestore.rules senere).
function angreBestilling(id) {
  const i = bestillinger.findIndex((b) => b.id === id && b.status === "ny");
  if (i !== -1) bestillinger.splice(i, 1);
  varsleLyttere();
}

function merkSomGjort(id) {
  const b = bestillinger.find((b) => b.id === id && b.status === "ny");
  if (b) {
    b.status = "gjort";
    b.gjortTid = new Date();
  }
  varsleLyttere();
}

// Registrer en funksjon som får hele lista nå og ved hver endring.
// Returnerer en "slutt å lytte"-funksjon, akkurat som onSnapshot.
function lyttPaBestillinger(fn) {
  lyttere.push(fn);
  fn(bestillinger.map((b) => ({ ...b })));
  return () => lyttere.splice(lyttere.indexOf(fn), 1);
}

// =====================================================================
// 2. VISNING
// =====================================================================

const ANTALL_SIST_LEVERT = 10;

const skjermer = {
  login: document.getElementById("login-skjerm"),
  plukker: document.getElementById("plukker-skjerm"),
  truck: document.getElementById("truck-skjerm"),
};

const varenummerFelt = document.getElementById("varenummer");
const bestillMelding = document.getElementById("bestill-melding");
const lister = {
  plukkerVentende: document.getElementById("plukker-ventende"),
  plukkerLevert: document.getElementById("plukker-levert"),
  truckBestillinger: document.getElementById("truck-bestillinger"),
  truckLevert: document.getElementById("truck-levert"),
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

function visMelding(tekst, type) {
  bestillMelding.textContent = tekst;
  bestillMelding.className = type; // "ok" eller "feil" – styles i CSS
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
      btn.disabled = true; // hindrer dobbelttrykk mens vi venter (viktig med database)
      knapp.vedTrykk(bestilling.id);
    });
    li.append(btn);
  }

  return li;
}

// ---------- Lyd og blink for truckfører ----------

// Nettlesere tillater bare lyd etter at brukeren har trykket på noe.
// Derfor lager vi AudioContext når man trykker "Logg inn".
let lydKontekst = null;

function lasOppLyd() {
  if (!lydKontekst) lydKontekst = new AudioContext();
  lydKontekst.resume();
}

// To korte pip, laget direkte i nettleseren – ingen lydfil trengs.
function spillPip() {
  if (!lydKontekst) return;
  const start = lydKontekst.currentTime;
  [0, 0.25].forEach((forsinkelse) => {
    const osc = lydKontekst.createOscillator();
    const volum = lydKontekst.createGain();
    osc.frequency.value = 880;
    volum.gain.value = 0.4;
    osc.connect(volum).connect(lydKontekst.destination);
    osc.start(start + forsinkelse);
    osc.stop(start + forsinkelse + 0.15);
  });
}

// Husker hvilke bestillinger vi har sett, så vi vet hva som er NYTT.
let kjenteIder = null; // null = vi har ikke tegnet noe ennå

// Siste data vi fikk fra datalaget, så vi kan tegne på nytt når en skjerm vises.
let sisteData = [];

// ---------- Tegning ----------

// Kalles ved hver endring i data. Tegner alle fire listene på nytt.
function tegnAlt(alle) {
  sisteData = alle;

  // Sortering skjer her på klienten (ikke i databasen) – da slipper vi indekser i Firestore.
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

  // Truck: ventende med Gjort
  lister.truckBestillinger.replaceChildren(
    ...ventende.map((b) => {
      const li = lagRad(b, "Bestilt " + klokkeslett(b.opprettet), {
        tekst: "Gjort",
        klasse: "knapp-gronn",
        vedTrykk: merkSomGjort,
      });
      if (nyeIder.includes(b.id)) li.classList.add("blink");
      return li;
    })
  );

  // Sist levert – samme innhold hos begge
  const levertRader = () => levert.map((b) => lagRad(b, "Levert " + klokkeslett(b.gjortTid)));
  lister.plukkerLevert.replaceChildren(...levertRader());
  lister.truckLevert.replaceChildren(...levertRader());

  // Pip bare hvis truckskjermen faktisk vises.
  if (nyeIder.length > 0 && aktivSkjerm() === "truck") spillPip();
}

// ---------- Hendelser ----------

// Sending: Enter i feltet eller trykk på Send.
document.getElementById("bestill-skjema").addEventListener("submit", (e) => {
  e.preventDefault();
  const nummer = varenummerFelt.value.trim(); // fjern mellomrom før og etter
  varenummerFelt.focus(); // klar for neste, uansett utfall

  if (nummer === "") return; // tomt felt: ingenting skjer

  if (!/^\d+$/.test(nummer)) {
    visMelding("Bare tall i varenummeret", "feil");
    return; // feltet beholdes så plukker kan rette det
  }

  leggTilBestilling(nummer);
  visMelding("✓ Sendt " + nummer, "ok");
  varenummerFelt.value = "";
});

// Innlogging (ingen passordsjekk før steg 5).
document.getElementById("login-skjema").addEventListener("submit", (e) => {
  e.preventDefault();
  lasOppLyd();
  const rolle = document.querySelector('input[name="rolle"]:checked').value;
  visSkjerm(rolle);
});

document.querySelectorAll(".logg-ut").forEach((knapp) => {
  knapp.addEventListener("click", () => {
    document.getElementById("passord").value = "";
    varenummerFelt.value = "";
    visMelding("", "");
    visSkjerm("login");
  });
});

// Start: lytt på data og tegn hver gang noe endres.
lyttPaBestillinger(tegnAlt);

// Feilsøking: står denne linja to ganger i konsollen, har siden lastet seg på nytt
// (og den lokale lista er da tømt). Slå på "Preserve log" i konsollen for å se det.
console.info("app.js startet", new Date().toLocaleTimeString("nb-NO"));

// MIDLERTIDIG testhjelp (fjernes i steg 5): lar deg lage en bestilling fra
// konsollen (F12) mens du står på truckskjermen, for å teste lyd og blink.
// Skriv f.eks.:  testBestilling("643275")
window.testBestilling = leggTilBestilling;
