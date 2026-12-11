// Configurazione del progetto Firebase (non è segreta: la protezione è data dal login, dalle regole del database e da App Check).
window.FB_CONFIG = {
  apiKey: "AIzaSyBcpnl8IVltLlsQycufHxnxvcBIRFVlUck",
  authDomain: "turnidm-2b8c4.firebaseapp.com",
  projectId: "turnidm-2b8c4",
  storageBucket: "turnidm-2b8c4.firebasestorage.app",
  messagingSenderId: "575196322378",
  appId: "1:575196322378:web:034aa24ab091e7903024b3"
};
// Chiave del sito reCAPTCHA Enterprise registrata in App Check (serve per usare Gemini).
window.RECAPTCHA_KEY = '6LfjFkUuAAAAACBKnsA-efwIEQKJ-9RlFmsM2it0';
// Modello Gemini usato per leggere foto e PDF dei turni (Firebase AI Logic).
window.AI_MODEL = 'gemini-3.8-flash';
// Modello per la seconda lettura (indipendente). Un modello diverso riduce il rischio che sbaglino allo stesso modo.
window.AI_MODEL_B = 'gemini-3.8-flash';
// Email Google che possono usare l'app (vuoto = tutte). Deve coincidere con la lista nelle regole di Firestore.
window.AUTORIZZATI = [];
// Massimo di foto/PDF letti con Gemini al giorno su ogni dispositivo.
window.MAX_FOTO_GIORNO = 20;
// Nome da cercare nel file turni.
window.NOME = 'SERENA';
