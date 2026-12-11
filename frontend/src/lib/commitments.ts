// Fast client-side commitment / deadline detector for live & post-call transcript highlighting.

const COMMITMENT_RX =
  /\b(entro\s+(?:oggi|domani|luned[iì]|marted[iì]|mercoled[iì]|gioved[iì]|venerd[iì]|sabato|domenica|settimana|fine\s+mese|\d{1,2}[/-]\d{1,2})|ti\s+mando|vi\s+mando|mando\s+(?:la\s+)?mail|devo\s+(?:fare|mandare|controllare|sentire|verificare|sistemare)|dobbiamo\s+(?:fare|mandare|controllare|depositare|chiedere|verificare)|mi\s+occupo|prendo\s+in\s+carico|ci\s+aggiorniamo|action\s+item|scadenza|deadline|follow[\s-]?up|da\s+fare\s+entro)\b/i;

export function detectCommitment(text: string): string | null {
  if (!text || text.length < 8) return null;
  const m = text.match(COMMITMENT_RX);
  return m ? m[0] : null;
}
