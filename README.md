# Turni

App personale (PWA) per consultare i turni di lavoro letti dal planning settimanale del negozio.
Funziona su telefono e PC, con accesso Google e dati in Firebase (Firestore), visibili solo al proprietario dell'account.

- **Importa file turni**: foto/screenshot, PDF o Excel del planning. Legge i turni di tutti; ognuno sceglie "chi sei" e vede in evidenza i propri (gli unici che può correggere), con i colleghi in sola lettura. Ogni account ha i suoi dati.
- Excel: lettura diretta delle celle. Foto e PDF: due letture indipendenti con Gemini (Firebase AI Logic); un giorno è accettato solo se le due letture coincidono e il totale ORE della riga torna, altrimenti risulta "Non leggibile".
- Per ogni giorno: entrata e uscita, correzione a mano, appunti. Il planning originale di ogni settimana resta consultabile.
- Esporta in calendario (.ics), Excel e backup .json.

App: https://sampaolifederico-netizen.github.io/TurniDm/

Il repository contiene solo il codice: nessun dato personale.
Librerie incluse: SheetJS (Apache 2.0), Firebase JS SDK (Apache 2.0).
