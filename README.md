# ProsjektEffektivitetp-jobb

# Lagerbestilling

En enkel webapp som erstatter papirlapper på lageret. Plukkeren sender varenummeret
for en tom hylle digitalt, og truckføreren får det rett opp på skjermen.

## Problemet

Når en plukker i dag ser at en hylle er tom, skjer dette:

1. Varenummeret skrives på en papirlapp med tusj
2. Lappen henges opp på en tavle
3. Truckføreren kjører til tavla og henter lappen
4. Varen fylles på og registreres i systemet

Det tar tid, lapper kan bli uleselige eller forsvinne, og truckføreren må kjøre
til tavla for å se om det er noe nytt.

## Løsningen

Plukker og truckfører har hver sin skjerm (nettbrett på trucken). I appen:

- **Plukker** skriver inn varenummeret (f.eks. `643275`) og trykker Enter
- **Truckfører** får bestillingen live på en liste, med den eldste øverst
- Når varen er fylt på, trykker truckføreren **Gjort**, og bestillingen
  forsvinner fra lista hos begge

Ingen papir, ingen tavle, ingen ekstra kjøring.

## Funksjoner

- To roller med egen innlogging: **Plukker** og **Truckfører**
- Sending med Enter, tilpasset fysisk tastatur og nummertaster på trucken
- Liste sortert med eldste bestilling først
- Plukker kan angre en bestilling som er tastet feil
- «Sist levert» viser hva som nylig er fylt på
- Store knapper og høy kontrast, laget for nettbrett og bruk med hansker

## Teknologi

- **HTML, CSS og JavaScript**, uten rammeverk og byggesteg
- **Firebase Authentication** for innlogging
- **Cloud Firestore** for sanntidsoppdatering mellom skjermene
- **GitHub Pages** for hosting

Hele løsningen kjører gratis (GitHub Pages + Firebase Spark-planen).

## Status

🚧 Under utvikling: prototype for å teste konseptet på lageret.

- [x] Grensesnitt for innlogging, plukker og truckfører
- [x] Grunnleggende design tilpasset nettbrett
- [x] Logikk for sending, angring og «gjort»
- [x] Firebase-innlogging og sanntidsdatabase
- [x] Sikkerhetsregler i Firestore
- [x] Publisering på GitHub Pages

## Planer videre

- Vise varenavnet automatisk når varenummeret tastes inn
- Prioritering av hastebestillinger
- Integrasjon med lagersystemet, så bestillinger ikke må registreres manuelt

## Prøv appen

https://jonasmp02.github.io/ProsjektEffektivitetp-jobb/

## Kjøre lokalt

1. Klon repoet
2. Åpne mappa i VS Code
3. Høyreklikk på `index.html` → **Open with Live Server**

## Om prosjektet

Laget av Jonas Moen Pettersen, med utgangspunkt i egen erfaring som lagerarbeider
i jule- og sommerferier.