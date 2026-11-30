-- Aufgaben an Einrichtung und Gemeinschaftsraum, dazu Uhrzeit und
-- Wiederholung (Wunsch Dennis, 30.11.2026: "Todos nicht nur für die
-- Klienten, sondern auch für die Einrichtungen bis runter in die
-- Zimmerebene" und "allgemein eine Todo-Liste mit Zeiten und
-- Wiederholungen").
--
-- Bewusst KEINE zweite Aufgabentabelle: Zimmer-Aufgaben, persoenliche
-- Aufgaben und Aufgaben aus dem Verlauf leben schon in `aufgabe` (0033,
-- 0078). Eine Einrichtungs-Aufgabe unterscheidet sich nur im Bezug -- eine
-- eigene Tabelle haette "Meine Aufgaben", die Zaehler und das Dashboard
-- gezwungen, zwei Quellen zusammenzufuehren.
--
-- Bezug: hoechstens EINER von standort_id, raum_id, zimmer_id. Der Standort
-- einer Raum- oder Zimmer-Aufgabe wird beim Lesen ueber raum/zimmer
-- abgeleitet (Regel 4) und nicht zusaetzlich gespeichert -- sonst koennte
-- eine Aufgabe am Zimmer in Haus A haengen und zugleich an Haus B.
ALTER TABLE standort_raum ADD CONSTRAINT standort_raum_id_mandant_uq UNIQUE (id, mandant_id);

ALTER TABLE aufgabe ADD COLUMN standort_id uuid;
ALTER TABLE aufgabe ADD COLUMN raum_id uuid;
-- Zusammengesetzt, damit eine Aufgabe nie auf die Einrichtung eines
-- anderen Traegers zeigen kann (RLS prueft nur die eigene mandant_id).
-- Kein ON DELETE: Standorte und Raeume werden deaktiviert, nie geloescht.
ALTER TABLE aufgabe ADD CONSTRAINT aufgabe_standort_fk
  FOREIGN KEY (standort_id, mandant_id) REFERENCES standort (id, mandant_id);
ALTER TABLE aufgabe ADD CONSTRAINT aufgabe_raum_fk
  FOREIGN KEY (raum_id, mandant_id) REFERENCES standort_raum (id, mandant_id);
ALTER TABLE aufgabe ADD CONSTRAINT aufgabe_ein_bezug
  CHECK (num_nonnulls(standort_id, raum_id, zimmer_id) <= 1);

CREATE INDEX aufgabe_standort_offen_idx ON aufgabe (mandant_id, standort_id) WHERE erledigt_am IS NULL AND standort_id IS NOT NULL;
CREATE INDEX aufgabe_raum_offen_idx ON aufgabe (mandant_id, raum_id) WHERE erledigt_am IS NULL AND raum_id IS NOT NULL;

-- Der Bezug wird nach dem Anlegen nicht umgehaengt (wie klient_eintrag_id,
-- 0078): eine Aufgabe "Heizung Zimmer 3" ist an Zimmer 5 eine andere
-- Aufgabe. Trigger statt Spaltenrechte aus demselben Grund wie dort.
CREATE FUNCTION aufgabe_ort_bezug_fest() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.standort_id IS DISTINCT FROM OLD.standort_id
     OR NEW.raum_id IS DISTINCT FROM OLD.raum_id
     OR NEW.zimmer_id IS DISTINCT FROM OLD.zimmer_id THEN
    RAISE EXCEPTION 'Der Bezug einer Aufgabe (Einrichtung, Raum, Zimmer) kann nicht geändert werden.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER aufgabe_ort_bezug_fest
  BEFORE UPDATE OF standort_id, raum_id, zimmer_id ON aufgabe
  FOR EACH ROW EXECUTE FUNCTION aufgabe_ort_bezug_fest();

-- RLS: Aufgaben mit Ortsbezug sieht der ganze Traeger auf Datenbankebene,
-- die Standort-Schranke sitzt im Service -- genau wie bisher bei
-- Zimmer-Aufgaben (Begruendung in 0033). Nur persoenliche Aufgaben bleiben
-- auf Ersteller:in und zugewiesene Person beschraenkt.
DROP POLICY aufgabe_isolation ON aufgabe;
CREATE POLICY aufgabe_isolation ON aufgabe
  USING (
    mandant_id = current_setting('app.mandant_id', true)::uuid
    AND (
      zimmer_id IS NOT NULL
      OR standort_id IS NOT NULL
      OR raum_id IS NOT NULL
      OR erstellt_von = current_setting('app.benutzer_id', true)::uuid
      OR zugewiesen_an = current_setting('app.benutzer_id', true)::uuid
    )
  );

-- ---------------------------------------------------------------------------
-- Uhrzeit und Wiederholung
-- ---------------------------------------------------------------------------
-- Eine wiederkehrende Aufgabe ist eine KETTE einzelner Aufgaben, kein
-- Regelobjekt mit berechneten Vorkommen: beim Erledigen entsteht die
-- naechste Zeile. So bleibt "offen = erledigt_am IS NULL" (0033) die
-- einzige Wahrheit, jede Instanz hat ihr eigenes "erledigt von/am", und
-- alle bestehenden Listen, Zaehler und Badges funktionieren unveraendert.
--
-- wiederholung_anker ist das Datum, von dem aus gerechnet wird. Ohne ihn
-- wuerde "monatlich ab 31.01." ueber 28.02. auf 28.03. abrutschen, weil
-- jede Instanz vom gekuerzten Datum der vorherigen ausginge.
CREATE TYPE aufgabe_wiederholung AS ENUM ('taeglich', 'woechentlich', 'monatlich', 'jaehrlich');

ALTER TABLE aufgabe ADD COLUMN faellig_um time;
ALTER TABLE aufgabe ADD COLUMN wiederholung aufgabe_wiederholung;
ALTER TABLE aufgabe ADD COLUMN wiederholung_intervall smallint NOT NULL DEFAULT 1
  CHECK (wiederholung_intervall BETWEEN 1 AND 99);
ALTER TABLE aufgabe ADD COLUMN wiederholung_anker date;
-- UNIQUE: zu einer erledigten Instanz gibt es hoechstens eine Nachfolgerin,
-- auch wenn zwei Personen gleichzeitig "Erledigen" druecken.
ALTER TABLE aufgabe ADD COLUMN vorgaenger_id uuid UNIQUE;
ALTER TABLE aufgabe ADD CONSTRAINT aufgabe_vorgaenger_fk
  FOREIGN KEY (vorgaenger_id, mandant_id) REFERENCES aufgabe (id, mandant_id) ON DELETE SET NULL (vorgaenger_id);

-- Eine Uhrzeit ohne Tag und eine Wiederholung ohne Startdatum ergeben
-- keinen Sinn; der Anker gehoert genau dann dazu, wenn wiederholt wird.
ALTER TABLE aufgabe ADD CONSTRAINT aufgabe_uhrzeit_braucht_tag
  CHECK (faellig_um IS NULL OR faellig_am IS NOT NULL);
ALTER TABLE aufgabe ADD CONSTRAINT aufgabe_wiederholung_braucht_tag
  CHECK ((wiederholung IS NULL) = (wiederholung_anker IS NULL) AND (wiederholung IS NULL OR faellig_am IS NOT NULL));
