// app.js – steg 1: bare bytting mellom skjermene, ingen passordsjekk ennå.

// Hent de tre seksjonene én gang, så vi slipper å lete i DOM-en hver gang.
const skjermer = {
  login: document.getElementById("login-skjerm"),
  plukker: document.getElementById("plukker-skjerm"),
  truck: document.getElementById("truck-skjerm"),
};

const varenummerFelt = document.getElementById("varenummer");

// Vis én skjerm og skjul resten. "hidden"-attributtet gjør jobben.
function visSkjerm(navn) {
  for (const [nokkel, element] of Object.entries(skjermer)) {
    element.hidden = nokkel !== navn;
  }
  // Plukker skal kunne begynne å taste med en gang.
  if (navn === "plukker") varenummerFelt.focus();
}

// Sending: Enter i feltet eller trykk på Send utløser "submit" på skjemaet.
document.getElementById("bestill-skjema").addEventListener("submit", (e) => {
  e.preventDefault(); // ellers lastes siden på nytt
  // Steg 3: her lager vi selve bestillingen og tømmer feltet.
  varenummerFelt.focus(); // klar for neste nummer
});

// Innlogging: finn valgt rolle og vis riktig skjerm.
document.getElementById("login-skjema").addEventListener("submit", (e) => {
  e.preventDefault(); // hindrer at siden lastes på nytt
  const rolle = document.querySelector('input[name="rolle"]:checked').value;
  visSkjerm(rolle); // "plukker" eller "truck"
});

// Begge "Logg ut"-knappene sender deg tilbake til innlogging.
document.querySelectorAll(".logg-ut").forEach((knapp) => {
  knapp.addEventListener("click", () => {
    document.getElementById("passord").value = "";
    visSkjerm("login");
  });
});
