import { useEffect, useState } from "react";
import type { MandantDto } from "@zimmerakte/shared";
import { api } from "../../api/client";
import type { AdminBereich, AdminRechte } from "./bereiche";

/**
 * Was die Uebersicht der Admin-Konsole ueber den Traeger weiss. Jedes Feld
 * ist null, solange es nicht geladen ist ODER die Person es nicht sehen darf
 * -- die Uebersicht zeigt dann die Zeile nicht, statt "0" zu behaupten.
 */
export interface AdminLage {
  /** Aktive Konten ohne Position, also ohne Account-Typ (Namen fuer den Hinweis). */
  kontenOhneTyp: string[] | null;
  accountTypen: number | null;
  logos: number | null;
  einrichtungen: { aktiv: number; stillgelegt: number } | null;
}

const LEER: AdminLage = { kontenOhneTyp: null, accountTypen: null, logos: null, einrichtungen: null };

/**
 * Laedt nur, wofuer die Person das Recht hat (die API lehnt den Rest
 * ohnehin ab). `stand` wechselt beim Betreten und Verlassen der Konsole:
 * wer dort ein Logo hochlaedt oder im Organigramm einen Typ zuweist, soll
 * die Zahl am Menuepunkt danach stimmen sehen, ohne neu zu laden.
 */
export function useAdminLage(rechte: AdminRechte | null, stand: unknown): AdminLage {
  const [lage, setLage] = useState<AdminLage>(LEER);
  const accountTypen = !!rechte?.traeger.accountTypen;
  const erscheinungsbild = !!rechte?.traeger.erscheinungsbild;
  const standorte = !!rechte?.traeger.standorte;

  useEffect(() => {
    let aktiv = true;
    const setze = (teil: Partial<AdminLage>) => aktiv && setLage((alt) => ({ ...alt, ...teil }));
    if (accountTypen) {
      api
        .benutzerListe()
        .then((liste) => setze({ kontenOhneTyp: liste.filter((b) => b.aktiv && b.positionen.length === 0).map((b) => b.name) }))
        .catch(() => setze({ kontenOhneTyp: null }));
      api
        .organigrammAccountTypen()
        .then((t) => setze({ accountTypen: t.length }))
        .catch(() => setze({ accountTypen: null }));
    }
    if (erscheinungsbild) {
      api
        .traegerDateien()
        .then((d) => setze({ logos: d.filter((x) => x.art === "logo").length }))
        .catch(() => setze({ logos: null }));
    }
    if (standorte) {
      api
        .standorteVerwaltung()
        .then((s) => setze({ einrichtungen: { aktiv: s.filter((x) => x.aktiv).length, stillgelegt: s.filter((x) => !x.aktiv).length } }))
        .catch(() => setze({ einrichtungen: null }));
    }
    return () => {
      aktiv = false;
    };
  }, [accountTypen, erscheinungsbild, standorte, stand]);

  return lage;
}

export interface AdminHinweis {
  schluessel: string;
  art: "achtung" | "info";
  titel: string;
  text: string;
  aktion: string;
  /** Bereich der Konsole -- oder "organigramm": Typen weist man an der Position zu. */
  ziel: AdminBereich | "organigramm";
}

/**
 * "Zu erledigen": nur Dinge, die nachweislich fehlen und die die Person
 * selbst beheben darf. Die Zahl am Menuepunkt ist genau diese Liste --
 * deshalb hier und nicht in der Uebersicht berechnet.
 */
export function adminHinweise(
  lage: AdminLage,
  mandant: MandantDto | null,
  rechte: AdminRechte | null,
  neueRueckmeldungen = 0,
): AdminHinweis[] {
  if (!rechte) return [];
  const h: AdminHinweis[] = [];
  if (rechte.rueckmeldungen && neueRueckmeldungen > 0) {
    h.push({
      schluessel: "rueckmeldungen-neu",
      art: "info",
      titel: neueRueckmeldungen === 1 ? "1 neue Rückmeldung" : `${neueRueckmeldungen} neue Rückmeldungen`,
      text: "Ideen oder Fehler aus dem Team warten auf Ihre Prüfung.",
      aktion: "Ansehen",
      ziel: "rueckmeldungen-eingang",
    });
  }
  const ohneTyp = lage.kontenOhneTyp;
  if (rechte.traeger.accountTypen && ohneTyp && ohneTyp.length > 0) {
    const namen = ohneTyp.slice(0, 3).join(", ") + (ohneTyp.length > 3 ? ` und ${ohneTyp.length - 3} weitere` : "");
    h.push({
      schluessel: "konten-ohne-typ",
      art: "achtung",
      titel: ohneTyp.length === 1 ? "1 Konto hat keinen Account-Typ" : `${ohneTyp.length} Konten haben keinen Account-Typ`,
      text: `Ohne Typ dürfen sie fast nichts. Betrifft: ${namen}.`,
      aktion: "Im Organigramm zuweisen",
      ziel: "organigramm",
    });
  }
  if (rechte.traeger.datenschutz && mandant && !mandant.einladung2faPflicht) {
    h.push({
      schluessel: "2fa-pflicht",
      art: "achtung",
      titel: "Zwei-Faktor-Anmeldung ist für neue Konten nicht Pflicht",
      text: "Empfohlen, weil hecaso Sozialdaten verarbeitet.",
      aktion: "Einstellen",
      ziel: "anmeldung",
    });
  }
  if (rechte.traeger.erscheinungsbild && lage.logos === 0) {
    h.push({
      schluessel: "logo-fehlt",
      art: "info",
      titel: "Für PDF-Exporte fehlt das Logo",
      text: "Formulare und Quittungen erscheinen ohne Logo im Briefkopf.",
      aktion: "Hochladen",
      ziel: "dokumente",
    });
  }
  return h;
}
