import { useCallback, useState, type ReactNode } from "react";
import type { FreigabeArt, FreigabeDto, ProtokollDto, ProtokollUnterschriftDto } from "@zimmerakte/shared";
import { api } from "../api/client";
import type { Tab } from "../navigation";
import { meldeAufgabenGeaendert } from "../aufgabenZaehler";
import { UnterschriftDialog } from "./UnterschriftDialog";

/**
 * Wohin eine Freigabe fuehrt. Die Entscheidung selbst faellt bewusst im
 * bestehenden Dialog der jeweiligen Stelle (Storno in der Buchung, Spartopf
 * im Kassenbuch der Person, Kapazitaet im Zimmer): dort stehen der Kontext
 * und die Begruendungsfelder, und es gibt nur EINEN Weg, eine Freigabe zu
 * erteilen -- ein zweiter Knopf hier wuerde die Vier-Augen-Regeln doppeln.
 * Einzige Ausnahme ist die Unterschrift: dafuer gibt es keinen Ort ausser
 * dem Protokoll, und der Dialog ist ohnehin eigenstaendig.
 */
export interface FreigabeNavigation {
  zu: (ziel: Tab, extra?: { klientId?: string; kassenbuchKlientId?: string }) => void;
  belegung: (standortId: string | null) => void;
}

export const FREIGABE_AKTION_LABEL: Record<FreigabeArt, string> = {
  storno: "Prüfen",
  spartopf: "Prüfen",
  kapazitaet: "Prüfen",
  vertretung: "Ansehen",
  unterschrift: "Unterschreiben",
  rueckmeldung: "Ansehen",
  rechnung: "Prüfen",
  rang: "Rang vergeben",
};

export function useFreigabeOeffnen(navigation: FreigabeNavigation, nachUnterschrift: () => void): {
  oeffnen: (f: FreigabeDto) => Promise<void>;
  dialog: ReactNode;
} {
  const [unterschrift, setUnterschrift] = useState<{ protokoll: ProtokollDto; platz: ProtokollUnterschriftDto } | null>(null);

  const oeffnen = useCallback(
    async (f: FreigabeDto) => {
      switch (f.art) {
        case "storno":
        case "spartopf":
          navigation.zu("kassenbuch", f.klientId ? { kassenbuchKlientId: f.klientId } : {});
          return;
        case "kapazitaet":
          navigation.belegung(f.standortId);
          return;
        case "vertretung":
          navigation.zu("vertretung");
          return;
        case "rueckmeldung":
          navigation.zu("rueckmeldungen");
          return;
        case "rang":
          navigation.zu("mitarbeitende");
          return;
        case "rechnung":
          navigation.zu("klienten", f.klientId ? { klientId: f.klientId } : {});
          return;
        case "unterschrift": {
          if (!f.protokollId) return;
          const p = await api.protokoll(f.protokollId);
          const platz = p.unterschriften.find((x) => x.baustein === f.baustein && x.platz === f.platz && x.darfIch && !x.geleistet);
          // Inzwischen von jemand anderem geleistet: Liste neu laden statt
          // einen Dialog fuer einen Platz zu oeffnen, den es nicht mehr gibt.
          if (!platz) {
            nachUnterschrift();
            return;
          }
          setUnterschrift({ protokoll: p, platz });
          return;
        }
      }
    },
    [navigation, nachUnterschrift],
  );

  const dialog = unterschrift ? (
    <UnterschriftDialog
      protokoll={unterschrift.protokoll}
      platz={unterschrift.platz}
      onClose={() => setUnterschrift(null)}
      onFertig={() => {
        setUnterschrift(null);
        meldeAufgabenGeaendert();
        nachUnterschrift();
      }}
    />
  ) : null;

  return { oeffnen, dialog };
}
