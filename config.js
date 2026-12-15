// config.js – Firebase-oppsett for prosjektet "lagerbestilling".
//
// Disse verdiene er IKKE hemmelige. De er laget for å ligge i nettleseren og kan
// trygt ligge i et offentlig repo. Det som beskytter dataene er firestore.rules.
// Passordet skal ALDRI ligge her eller i noen annen fil.
//
// apiKey er synlig MED VILJE. GitHub kan varsle om "Google API Key" i denne fila –
// det er forventet og kan lukkes som "False positive". En Firebase-nøkkel for web
// gir ingen tilgang alene; den må uansett sendes til nettleseren for at siden skal
// virke, så den kan ikke skjules. Å bytte den hjelper ikke.

export const firebaseConfig = {
  apiKey: "AIzaSyDRLsOE5Pb0Z2sAsJOHKN5Ri1AcuGi3q1c",
  authDomain: "lagerbestilling.firebaseapp.com",
  projectId: "lagerbestilling",
  storageBucket: "lagerbestilling.firebasestorage.app",
  messagingSenderId: "942960479271",
  appId: "1:942960479271:web:a385713834826d35571202",
};

// Rollevalget på innloggingsskjermen bestemmer hvilken konto vi logger inn med.
// Må stemme med brukerne i Firebase Authentication OG med firestore.rules.
export const BRUKERE = {
  plukker: "plukker@lager.no",
  truck: "truckforer@lager.no",
};
