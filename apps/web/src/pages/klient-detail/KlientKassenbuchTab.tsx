import { KontoAnsicht } from "../../components/kassenbuch/KontoAnsicht";

/**
 * Finanzen → Kassenbuch in der Akte. Dieselbe Kontoansicht wie im Kassenbuch
 * unter „Personen“: vorher zeigte die Akte eine eigene Kartenliste ohne
 * Stand, und Abschluss-Monat und Liste hatten verschiedene Zeitraeume.
 */
export function KlientKassenbuchTab({ klientId }: { klientId: string }) {
  return <KontoAnsicht klientId={klientId} />;
}
