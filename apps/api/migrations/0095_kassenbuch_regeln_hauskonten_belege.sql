-- Kassenbuch Teil 5: Buchungsarten mit Regel, Auszahlungsregel je Klient:in,
-- Hauskonten je Haus und Belege an Buchungen (Konzept
-- kassenbuch-regeln/konzept-kassenbuch-regeln.md, Fragen beantwortet und
-- freigegeben von Dennis am 05.12.2026: "setz das bitte um").
--
-- Regel 5 bleibt: eine Kassenbuchung wird nie geaendert. Die neuen Spalten an
-- kassenbuchung stehen deshalb nicht in der GRANT-UPDATE-Liste aus 0011.
--
--  1. Hauskonten (hauskonto_art): Verrechnungskonten je Haus neben der
--     Hauskasse, z. B. "Strom". Die Hauskasse bleibt das Bargeld des Hauses
--     und ist KEINE Zeile hier (hauskonto_art_id NULL = Hauskasse) -- so
--     bleiben alle bisherigen Buchungen ohne Nachtrag richtig.
--  2. Buchungsart mit Regel: "Einbehalten fuer das Haus" = Typ mit
--     hauskonto_art_id. Eine solche Buchung ist EINE Zeile am Konto der
--     Person (Umbuchung, Topf verfuegbar, minus), die das Haus aus der
--     Belegung am Buchungstag mitschreibt (hauskonto_standort_id). Bewusst
--     keine zweite Zeile am Standort: die Sammelbuchung (0094) erzwingt eine
--     Person ODER ein Haus je Klammer, und zwei Zeilen fuer eine Bewegung
--     koennten beim Storno auseinanderlaufen.
--  3. Auszahlungsregel je Person, fest fuer einen Zeitraum (Monate), nie
--     geaendert, nur beendet oder aufgehoben.
--  4. Belege (Foto/PDF) an Buchungen: nie geloescht, nur als ersetzt markiert.

-- ---------------------------------------------------------------------------
-- 1. Hauskonten
-- ---------------------------------------------------------------------------
CREATE TABLE hauskonto_art (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- CASCADE wie bei kassenbuch_einstellung: das Konto "Strom" legt der
  -- Trigger beim Anlegen eines Traegers selbst an, es gehoert zum Traeger.
  mandant_id   uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE,
  bezeichnung  text NOT NULL CHECK (char_length(btrim(bezeichnung)) BETWEEN 1 AND 60),
  beschreibung text CHECK (char_length(beschreibung) <= 200),
  -- Ob ein Abschlag (Vergleichswert je Monat) eingetragen werden kann, z. B.
  -- der Stromabschlag. Nur Anzeige, keine Buchung.
  mit_abschlag boolean NOT NULL DEFAULT false,
  aktiv        boolean NOT NULL DEFAULT true,
  erstellt_am  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, mandant_id),
  UNIQUE (mandant_id, bezeichnung)
);
ALTER TABLE hauskonto_art ENABLE ROW LEVEL SECURITY;
ALTER TABLE hauskonto_art FORCE ROW LEVEL SECURITY;
CREATE POLICY hauskonto_art_isolation ON hauskonto_art
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
-- Wie die anderen Listen (0092): umbenennen und sperren ja, loeschen nein --
-- an einem Hauskonto haengen Buchungen.
REVOKE UPDATE, DELETE ON hauskonto_art FROM zimmerakte_app;
GRANT UPDATE (bezeichnung, beschreibung, mit_abschlag, aktiv) ON hauskonto_art TO zimmerakte_app;

-- Abschlag je Haus und Konto ab einem Monat (z. B. Strom 185 € ab 01.01.2026).
-- Eine Vorgabe, keine Buchung: der Service darf einen Eintrag loeschen.
CREATE TABLE hauskonto_abschlag (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id       uuid NOT NULL REFERENCES mandant(id),
  standort_id      uuid NOT NULL,
  hauskonto_art_id uuid NOT NULL,
  betrag_cent      integer NOT NULL CHECK (betrag_cent > 0),
  gilt_ab          date NOT NULL CHECK (extract(day FROM gilt_ab) = 1),
  angelegt_von     uuid NOT NULL,
  angelegt_am      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (standort_id, hauskonto_art_id, gilt_ab),
  FOREIGN KEY (standort_id, mandant_id) REFERENCES standort (id, mandant_id),
  FOREIGN KEY (hauskonto_art_id, mandant_id) REFERENCES hauskonto_art (id, mandant_id),
  FOREIGN KEY (angelegt_von, mandant_id) REFERENCES benutzer (id, mandant_id)
);
ALTER TABLE hauskonto_abschlag ENABLE ROW LEVEL SECURITY;
ALTER TABLE hauskonto_abschlag FORCE ROW LEVEL SECURITY;
CREATE POLICY hauskonto_abschlag_isolation ON hauskonto_abschlag
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE ON hauskonto_abschlag FROM zimmerakte_app;

-- ---------------------------------------------------------------------------
-- 2. Buchungsart mit Regel
-- ---------------------------------------------------------------------------
-- Die Regel ergibt sich aus den Spalten, es gibt keine zweite "verwendung"-
-- Spalte daneben (Regel 4: ein Zustand, ein Ort):
--   spartopf = 'ansparen'          -> Ansparen (0094)
--   spartopf = 'auszahlen'         -> Auszahlung aus dem Spartopf (0094)
--   hauskonto_art_id IS NOT NULL   -> Einbehalten fuer das Haus (neu)
--   sonst                          -> an die Person auszahlen / Gutschrift
ALTER TABLE kassenbuchung_typ
  ADD COLUMN hauskonto_art_id uuid,
  ADD COLUMN als_abzug boolean NOT NULL DEFAULT false,
  ADD COLUMN beleg_noetig boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT kassenbuchung_typ_hauskonto_fk FOREIGN KEY (hauskonto_art_id, mandant_id) REFERENCES hauskonto_art (id, mandant_id),
  ADD CONSTRAINT kassenbuchung_typ_eine_regel CHECK (hauskonto_art_id IS NULL OR spartopf IS NULL),
  -- HZL wird ausgezahlt, nie einbehalten: daran haengen Wochensperre und HZL-Liste.
  ADD CONSTRAINT kassenbuchung_typ_hzl_auszahlen CHECK (NOT ist_hzl OR (hauskonto_art_id IS NULL AND spartopf IS NULL));

ALTER TABLE kassenbuchung
  ADD COLUMN hauskonto_art_id uuid,
  ADD COLUMN hauskonto_standort_id uuid,
  ADD CONSTRAINT kassenbuchung_hauskonto_fk FOREIGN KEY (hauskonto_art_id, mandant_id) REFERENCES hauskonto_art (id, mandant_id),
  ADD CONSTRAINT kassenbuchung_hauskonto_standort_fk FOREIGN KEY (hauskonto_standort_id, mandant_id) REFERENCES standort (id, mandant_id),
  -- Am Konto einer Person: das Haus steht dabei, genau dann wenn einbehalten wird.
  ADD CONSTRAINT kassenbuchung_hauskonto_haus CHECK ((hauskonto_standort_id IS NOT NULL) = (klient_id IS NOT NULL AND hauskonto_art_id IS NOT NULL)),
  -- Einbehalten bewegt kein Geld: Umbuchung aus dem Topf verfuegbar.
  ADD CONSTRAINT kassenbuchung_hauskonto_einbehalten CHECK (
    hauskonto_art_id IS NULL OR klient_id IS NULL OR (zahlungsweg = 'umbuchung' AND topf = 'verfuegbar' AND betrag_cent < 0)),
  -- Ein Hauskonto ist ein Verrechnungskonto ohne eigene Kasse. Bargeld des
  -- Hauses liegt nur in der Hauskasse; was auf einem Hauskonto direkt
  -- gebucht wird, laeuft ueber das Bankkonto des Traegers.
  ADD CONSTRAINT kassenbuchung_hauskonto_bank CHECK (hauskonto_art_id IS NULL OR standort_id IS NULL OR zahlungsweg = 'ueberweisung');
CREATE INDEX kassenbuchung_hauskonto_idx ON kassenbuchung (hauskonto_standort_id, hauskonto_art_id) WHERE hauskonto_art_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. Auszahlungsregel
-- ---------------------------------------------------------------------------
-- Der Monatsbetrag ist fest fuer einen Zeitraum (Dennis: "jedem Klienten wird
-- fuer einen Zeitraum ein Betrag fest zugewiesen"). Deshalb ganze Monate: die
-- Abzuege und Viertel gehoeren immer zu einem Monat.
CREATE TABLE auszahlungsregel (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id       uuid NOT NULL REFERENCES mandant(id),
  klient_id        uuid NOT NULL,
  gilt_ab          date NOT NULL CHECK (extract(day FROM gilt_ab) = 1),
  gilt_bis         date CHECK (gilt_bis = (date_trunc('month', gilt_bis) + interval '1 month - 1 day')::date),
  monatsbetrag_cent integer NOT NULL CHECK (monatsbetrag_cent > 0),
  rhythmus         text NOT NULL CHECK (rhythmus IN ('woechentlich', 'zweiwoechentlich', 'monatlich')),
  -- ISO-Wochentag (1 = Montag).
  auszahlungstag   smallint NOT NULL CHECK (auszahlungstag BETWEEN 1 AND 7),
  abzug_zeitpunkt  text NOT NULL CHECK (abzug_zeitpunkt IN ('monatsanfang', 'eingang')),
  angelegt_von     uuid NOT NULL,
  angelegt_am      timestamptz NOT NULL DEFAULT now(),
  aufgehoben_von   uuid,
  aufgehoben_am    timestamptz,
  UNIQUE (id, mandant_id),
  CHECK (gilt_bis IS NULL OR gilt_bis >= gilt_ab),
  CHECK ((aufgehoben_von IS NULL) = (aufgehoben_am IS NULL)),
  FOREIGN KEY (klient_id, mandant_id) REFERENCES klient (id, mandant_id),
  FOREIGN KEY (angelegt_von, mandant_id) REFERENCES benutzer (id, mandant_id),
  FOREIGN KEY (aufgehoben_von, mandant_id) REFERENCES benutzer (id, mandant_id)
);
CREATE INDEX auszahlungsregel_klient_idx ON auszahlungsregel (klient_id, gilt_ab);
ALTER TABLE auszahlungsregel ENABLE ROW LEVEL SECURITY;
ALTER TABLE auszahlungsregel FORCE ROW LEVEL SECURITY;
CREATE POLICY auszahlungsregel_isolation ON auszahlungsregel
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
-- Eine Regel wird nicht geaendert: beenden (gilt_bis) oder aufheben, dann neu.
REVOKE UPDATE, DELETE ON auszahlungsregel FROM zimmerakte_app;
GRANT UPDATE (gilt_bis, aufgehoben_von, aufgehoben_am) ON auszahlungsregel TO zimmerakte_app;

-- Zwei gueltige Regeln fuer denselben Monat waeren zwei Wahrheiten ueber den
-- Wochenbetrag. Ohne btree_gist (braucht Superuser beim Einrichten) als
-- Trigger; die Sperre je Person serialisiert zwei gleichzeitige Anlagen.
CREATE FUNCTION auszahlungsregel_ueberschneidung_pruefen() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.aufgehoben_am IS NOT NULL THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('auszahlungsregel:' || NEW.klient_id::text));
  IF EXISTS (
    SELECT 1 FROM auszahlungsregel r
    WHERE r.klient_id = NEW.klient_id AND r.id <> NEW.id AND r.aufgehoben_am IS NULL
      AND daterange(r.gilt_ab, r.gilt_bis, '[]') && daterange(NEW.gilt_ab, NEW.gilt_bis, '[]')
  ) THEN
    RAISE EXCEPTION 'Für diesen Zeitraum gibt es schon eine Auszahlungsregel' USING ERRCODE = 'ZA004';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER auszahlungsregel_ueberschneidung
  BEFORE INSERT OR UPDATE OF gilt_bis, aufgehoben_am ON auszahlungsregel
  FOR EACH ROW EXECUTE FUNCTION auszahlungsregel_ueberschneidung_pruefen();

CREATE TABLE auszahlungsregel_abzug (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id  uuid NOT NULL REFERENCES mandant(id),
  regel_id    uuid NOT NULL,
  typ_id      uuid NOT NULL,
  betrag_cent integer NOT NULL CHECK (betrag_cent > 0),
  position    smallint NOT NULL CHECK (position BETWEEN 1 AND 9),
  UNIQUE (regel_id, position),
  UNIQUE (regel_id, typ_id),
  FOREIGN KEY (regel_id, mandant_id) REFERENCES auszahlungsregel (id, mandant_id),
  FOREIGN KEY (typ_id, mandant_id) REFERENCES kassenbuchung_typ (id, mandant_id)
);
ALTER TABLE auszahlungsregel_abzug ENABLE ROW LEVEL SECURITY;
ALTER TABLE auszahlungsregel_abzug FORCE ROW LEVEL SECURITY;
CREATE POLICY auszahlungsregel_abzug_isolation ON auszahlungsregel_abzug
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE, DELETE ON auszahlungsregel_abzug FROM zimmerakte_app;

-- Was mit einem 5. Auszahlungstag im Monat passiert (Dennis, 05.12.2026):
-- er gehoert schon zum Folgemonat -- entweder am 1. des Folgemonats
-- ausgezahlt ('verschieben', Vorgabe: dann ist das neue Geld schon da) oder
-- am Tag selbst als Vorgriff ('vorgriff').
ALTER TABLE kassenbuch_einstellung
  ADD COLUMN fuenfte_woche text NOT NULL DEFAULT 'verschieben' CHECK (fuenfte_woche IN ('verschieben', 'vorgriff'));
GRANT UPDATE (fuenfte_woche) ON kassenbuch_einstellung TO zimmerakte_app;

-- ---------------------------------------------------------------------------
-- 4. Belege
-- ---------------------------------------------------------------------------
-- Haengt immer am Kopf einer Buchung (Einzelbuchung oder Teil 1 einer
-- Sammelbuchung). Fotos werden beim Hochladen neu kodiert (ohne Ortsangaben),
-- PDFs bleiben bytegenau.
CREATE TABLE kassenbuchung_beleg (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id       uuid NOT NULL REFERENCES mandant(id),
  kassenbuchung_id uuid NOT NULL,
  dateiname        text NOT NULL CHECK (char_length(dateiname) BETWEEN 1 AND 200),
  mime_type        text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'application/pdf')),
  groesse          integer NOT NULL CHECK (groesse BETWEEN 1 AND 15000000),
  inhalt           bytea NOT NULL,
  sha256           text NOT NULL,
  hochgeladen_von  uuid NOT NULL,
  hochgeladen_am   timestamptz NOT NULL DEFAULT now(),
  ersetzt_von      uuid,
  ersetzt_am       timestamptz,
  ersetzt_grund    text CHECK (char_length(ersetzt_grund) <= 300),
  CHECK ((ersetzt_am IS NULL) = (ersetzt_von IS NULL)),
  CHECK ((ersetzt_am IS NULL) = (ersetzt_grund IS NULL)),
  FOREIGN KEY (kassenbuchung_id, mandant_id) REFERENCES kassenbuchung (id, mandant_id),
  FOREIGN KEY (hochgeladen_von, mandant_id) REFERENCES benutzer (id, mandant_id),
  FOREIGN KEY (ersetzt_von, mandant_id) REFERENCES benutzer (id, mandant_id)
);
CREATE INDEX kassenbuchung_beleg_buchung_idx ON kassenbuchung_beleg (kassenbuchung_id);
ALTER TABLE kassenbuchung_beleg ENABLE ROW LEVEL SECURITY;
ALTER TABLE kassenbuchung_beleg FORCE ROW LEVEL SECURITY;
CREATE POLICY kassenbuchung_beleg_isolation ON kassenbuchung_beleg
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE, DELETE ON kassenbuchung_beleg FROM zimmerakte_app;
GRANT UPDATE (ersetzt_von, ersetzt_am, ersetzt_grund) ON kassenbuchung_beleg TO zimmerakte_app;

-- ---------------------------------------------------------------------------
-- 5. DATEV
-- ---------------------------------------------------------------------------
-- Einbehaltenes Geld wechselt vom Verrechnungskonto der Klientengelder auf ein
-- Erloeskonto (Gegenkonto der Art) -- Bargeld bewegt sich dabei nicht, die
-- Kasse ist also nicht das Konto. Leer = Export dieser Zeilen gesperrt.
ALTER TABLE datev_einstellung
  ADD COLUMN klientgeld_konto integer CHECK (klientgeld_konto BETWEEN 1 AND 999999999);
GRANT UPDATE (klientgeld_konto) ON datev_einstellung TO zimmerakte_app;

-- ---------------------------------------------------------------------------
-- 6. Bestand und neue Traeger
-- ---------------------------------------------------------------------------
-- Dennis' Beispiel als Startpunkt: Hauskonto "Strom" (mit Abschlag), das
-- Stromgeld wird dorthin einbehalten. Nur NEUE Buchungen folgen der Regel;
-- bisher ausgezahltes Stromgeld bleibt, wie es gebucht wurde.
INSERT INTO hauskonto_art (mandant_id, bezeichnung, beschreibung, mit_abschlag)
  SELECT id, 'Strom', 'Stromkosten anteilig', true FROM mandant
  ON CONFLICT (mandant_id, bezeichnung) DO NOTHING;
UPDATE kassenbuchung_typ t SET hauskonto_art_id = h.id
  FROM hauskonto_art h
  WHERE h.mandant_id = t.mandant_id AND h.bezeichnung = 'Strom' AND t.bezeichnung = 'Stromgeld' AND t.spartopf IS NULL AND NOT t.ist_hzl;
UPDATE kassenbuchung_typ SET als_abzug = true WHERE hauskonto_art_id IS NOT NULL OR spartopf = 'ansparen';
UPDATE kassenbuchung_typ SET beleg_noetig = true WHERE spartopf = 'auszahlen';

CREATE OR REPLACE FUNCTION kassenbuchung_typ_standard_anlegen() RETURNS trigger AS $$
DECLARE
  strom uuid;
BEGIN
  INSERT INTO hauskonto_art (mandant_id, bezeichnung, beschreibung, mit_abschlag)
    VALUES (NEW.id, 'Strom', 'Stromkosten anteilig', true) RETURNING id INTO strom;
  INSERT INTO kassenbuchung_typ (mandant_id, bezeichnung, kommentar_pflicht, ist_hzl, spartopf, hauskonto_art_id, als_abzug, beleg_noetig) VALUES
    (NEW.id, 'HZL', false, true, NULL, NULL, false, false),
    (NEW.id, 'Einzahlung', true, false, NULL, NULL, false, false),
    (NEW.id, 'Sonstiges', true, false, NULL, NULL, false, false),
    (NEW.id, 'Stromgeld', false, false, NULL, strom, true, false),
    (NEW.id, 'Spargeld', false, false, 'ansparen', NULL, true, false),
    (NEW.id, 'Anschaffung aus Erspartem', true, false, 'auszahlen', NULL, false, true);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
