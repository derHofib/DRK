-- Leistungsarten und Abwesenheitsgruende als Listen je Traeger (Wunsch
-- Dennis, 03.12.2026: "dann sperre die einzelnen typen und nicht die
-- gesamte liste"). Bisher waren beide Listen als Ganzes fest (CHECK in 0072,
-- 0074, 0080, 0085). Jetzt kann der Traeger eigene Eintraege anlegen;
-- gesperrt sind nur noch die einzelnen Eintraege, an denen Logik haengt.
--
-- Warum ein Text-SCHLUESSEL und keine uuid als Bezug: die bestehenden
-- Spalten (stundenbuchung.leistungsart, abwesenheit.art, ...) enthalten
-- schon Schluessel wie 'krank' oder 'einzelbetreuung', und die Logik, die
-- an genau diesen Eintraegen haengt, fragt sie per Schluessel ab. Mit dem
-- Schluessel als Bezug bleibt jede bestehende Zeile gueltig, ohne sie
-- umzuschreiben -- bei append-only-Tabellen (Stunden, Abwesenheiten) waere
-- ein UPDATE ohnehin gesperrt. Eigene Eintraege bekommen einen erzeugten
-- Schluessel ("eigen-..."), die Bezeichnung steht nur in der Liste.
--
-- Was gesperrt ist und warum:
--   Leistungsarten
--     einzelbetreuung, gruppenangebot: die automatische Leistungsart von
--       Kalenderbuchungen (eine Klient:in = Einzelbetreuung, mehrere =
--       Gruppenangebot, shared terminStundenLeistungsart) zeigt auf genau
--       diese beiden. Ausgeblendet oder geloescht liefe jede automatische
--       Buchung ins Leere.
--   Abwesenheitsgruende
--     krank: Gesundheitsdatum (Art. 9 DSGVO), und der Name ist das, worauf
--       die Leitung im Jahreskalender schaut (Rangfolge "krank schlaegt
--       alles").
--     urlaub: Urlaubsplanung, und eine spaetere Urlaubskonto-Rechnung haengt
--       an genau diesem Eintrag.
--     frei: Freizeitausgleich -- das einzige, was KEINE Soll-Gutschrift im
--       Arbeitszeitkonto bekommt (0090). Umbenannt oder umgestellt waere
--       das Konto aller Mitarbeitenden rueckwirkend falsch.
--   Fortbildung, Begleitung, Beratung, Sonstiges sind normale Eintraege.
--
-- Gesperrt heisst: weder umbenennen noch ausblenden noch loeschen, bei
-- Abwesenheitsgruenden auch Farbe und Gutschrift fest. Die Reihenfolge darf
-- sich aendern. Durchgesetzt per Trigger, nicht per Codereview (Regel 5).
--
-- Benutzte Eintraege: eine Leistungsart, auf die schon Stunden gebucht
-- sind, laesst sich nicht mehr umbenennen -- die Bezeichnung steht auf dem
-- Leistungsnachweis fuer das Amt, und eine Umbenennung wuerde alle
-- bisherigen Nachweise still mitaendern. Ebenso ist die Gutschrift eines
-- benutzten Abwesenheitsgrunds fest: das Arbeitszeitkonto wird live
-- gerechnet (0090), eine Umstellung aenderte vergangene Monate. Der Weg ist
-- dann: ausblenden und einen neuen Eintrag anlegen. Die Bezeichnung eines
-- Abwesenheitsgrunds bleibt dagegen frei (reine Anzeige).
--
-- Gesundheitsschutz fuer eigene Abwesenheitsgruende: gilt automatisch, weil
-- der Service den Grund ZEILENWEISE ausblendet (0074, abwesenheit.service):
-- wer nicht die Person selbst ist und abwesenheiten.art-sehen nicht hat,
-- bekommt art = null, egal welcher Grund. Ein selbst angelegter Grund
-- ("Kur", "Arzttermin") ist damit genauso geschuetzt wie "krank". Die
-- Bezeichnungen der Liste selbst sind keine Personendaten und fuer alle
-- Mitarbeitenden lesbar (der Eintragen-Dialog braucht sie).

-- ---------------------------------------------------------------------------
-- Leistungsarten
-- ---------------------------------------------------------------------------
CREATE TABLE leistungsart (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id   uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE,
  schluessel   text NOT NULL CHECK (schluessel ~ '^[a-z][a-z0-9-]{1,39}$'),
  bezeichnung  text NOT NULL CHECK (length(btrim(bezeichnung)) BETWEEN 1 AND 60),
  gesperrt     boolean NOT NULL DEFAULT false,
  aktiv        boolean NOT NULL DEFAULT true,
  reihenfolge  integer NOT NULL DEFAULT 0,
  erstellt_am  timestamptz NOT NULL DEFAULT now(),

  CHECK (aktiv OR NOT gesperrt),
  UNIQUE (schluessel, mandant_id),
  UNIQUE (id, mandant_id)
);

CREATE UNIQUE INDEX leistungsart_bezeichnung_je_mandant ON leistungsart (mandant_id, lower(btrim(bezeichnung)));

ALTER TABLE leistungsart ENABLE ROW LEVEL SECURITY;
ALTER TABLE leistungsart FORCE ROW LEVEL SECURITY;
CREATE POLICY leistungsart_isolation ON leistungsart
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

-- schluessel, gesperrt, mandant_id sind nach dem Anlegen fest (Regel 3):
-- an schluessel haengen die Bezuege, an gesperrt der Schutz selbst.
REVOKE UPDATE ON leistungsart FROM zimmerakte_app;
GRANT UPDATE (bezeichnung, aktiv, reihenfolge) ON leistungsart TO zimmerakte_app;

CREATE FUNCTION leistungsart_schutz() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Ausnahme: der ganze Traeger wird geloescht (CASCADE oben).
    IF OLD.gesperrt AND EXISTS (SELECT 1 FROM mandant WHERE id = OLD.mandant_id) THEN
      RAISE EXCEPTION 'leistungsart: "%" ist gesperrt und kann nicht geloescht werden', OLD.bezeichnung
        USING ERRCODE = 'ZA006';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.gesperrt AND (NEW.bezeichnung IS DISTINCT FROM OLD.bezeichnung OR NEW.aktiv IS DISTINCT FROM OLD.aktiv) THEN
    RAISE EXCEPTION 'leistungsart: "%" ist gesperrt', OLD.bezeichnung
      USING ERRCODE = 'ZA006';
  END IF;
  -- stundenbuchung hat eine reine Traeger-Policy (0072): das EXISTS sieht
  -- alle Buchungen des Traegers, auch fremde.
  IF NEW.bezeichnung IS DISTINCT FROM OLD.bezeichnung
     AND EXISTS (SELECT 1 FROM stundenbuchung WHERE mandant_id = OLD.mandant_id AND leistungsart = OLD.schluessel) THEN
    RAISE EXCEPTION 'leistungsart: auf "%" sind schon Stunden gebucht, die Bezeichnung bleibt', OLD.bezeichnung
      USING ERRCODE = 'ZA007';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER leistungsart_schutz
  BEFORE UPDATE OR DELETE ON leistungsart
  FOR EACH ROW EXECUTE FUNCTION leistungsart_schutz();

-- Startbestand = die bisherige feste Liste, gleiche Schluessel und Namen.
INSERT INTO leistungsart (mandant_id, schluessel, bezeichnung, gesperrt, reihenfolge)
SELECT m.id, v.schluessel, v.bezeichnung, v.gesperrt, v.reihenfolge
FROM mandant m
CROSS JOIN (VALUES
  ('einzelbetreuung', 'Einzelbetreuung', true, 0),
  ('gruppenangebot', 'Gruppenangebot', true, 1),
  ('begleitung', 'Begleitung', false, 2),
  ('beratung', 'Beratung', false, 3),
  ('sonstiges', 'Sonstiges', false, 4)
) AS v (schluessel, bezeichnung, gesperrt, reihenfolge);

-- ---------------------------------------------------------------------------
-- Abwesenheitsgruende
-- ---------------------------------------------------------------------------
-- farbe ist ein Schluessel wie bei termin_typ (0085), aus den vier Farbtoenen,
-- die den Abwesenheiten vorbehalten sind: so sieht ein eigener Grund nie wie
-- ein Termin aus, und die Helligkeit bleibt im CSS (CLAUDE.md Regel 7).
--
-- gutschrift: bekommt ein Tag mit diesem Grund im Arbeitszeitkonto das Soll
-- gutgeschrieben (wie Urlaub, krank, Fortbildung) oder nicht (wie "frei",
-- dort baut man das Konto ab)? Vorher hart im Code ("alles ausser frei").
CREATE TABLE abwesenheit_grund (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id   uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE,
  schluessel   text NOT NULL CHECK (schluessel ~ '^[a-z][a-z0-9-]{1,39}$' AND schluessel <> 'abwesend'),
  bezeichnung  text NOT NULL CHECK (length(btrim(bezeichnung)) BETWEEN 1 AND 60),
  farbe        text NOT NULL CHECK (farbe IN ('rot', 'gelb', 'hellblau', 'lila')),
  gutschrift   boolean NOT NULL DEFAULT true,
  gesperrt     boolean NOT NULL DEFAULT false,
  aktiv        boolean NOT NULL DEFAULT true,
  reihenfolge  integer NOT NULL DEFAULT 0,
  erstellt_am  timestamptz NOT NULL DEFAULT now(),

  CHECK (aktiv OR NOT gesperrt),
  UNIQUE (schluessel, mandant_id),
  UNIQUE (id, mandant_id)
);

CREATE UNIQUE INDEX abwesenheit_grund_bezeichnung_je_mandant ON abwesenheit_grund (mandant_id, lower(btrim(bezeichnung)));

ALTER TABLE abwesenheit_grund ENABLE ROW LEVEL SECURITY;
ALTER TABLE abwesenheit_grund FORCE ROW LEVEL SECURITY;
CREATE POLICY abwesenheit_grund_isolation ON abwesenheit_grund
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

REVOKE UPDATE ON abwesenheit_grund FROM zimmerakte_app;
GRANT UPDATE (bezeichnung, farbe, gutschrift, aktiv, reihenfolge) ON abwesenheit_grund TO zimmerakte_app;

CREATE FUNCTION abwesenheit_grund_schutz() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.gesperrt AND EXISTS (SELECT 1 FROM mandant WHERE id = OLD.mandant_id) THEN
      RAISE EXCEPTION 'abwesenheit_grund: "%" ist gesperrt und kann nicht geloescht werden', OLD.bezeichnung
        USING ERRCODE = 'ZA006';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.gesperrt AND (NEW.bezeichnung IS DISTINCT FROM OLD.bezeichnung
                       OR NEW.aktiv IS DISTINCT FROM OLD.aktiv
                       OR NEW.farbe IS DISTINCT FROM OLD.farbe
                       OR NEW.gutschrift IS DISTINCT FROM OLD.gutschrift) THEN
    RAISE EXCEPTION 'abwesenheit_grund: "%" ist gesperrt', OLD.bezeichnung
      USING ERRCODE = 'ZA006';
  END IF;
  -- Die Policy von abwesenheit (0074) verlangt nur Traeger + angemeldete
  -- Person, nicht "eigene Zeile": das EXISTS sieht alle Abwesenheiten des
  -- Traegers. Stornierte zaehlen nicht -- sie stehen in keinem Konto.
  IF NEW.gutschrift IS DISTINCT FROM OLD.gutschrift
     AND EXISTS (SELECT 1 FROM abwesenheit WHERE mandant_id = OLD.mandant_id AND art = OLD.schluessel AND storniert_am IS NULL) THEN
    RAISE EXCEPTION 'abwesenheit_grund: "%" ist schon eingetragen, die Gutschrift bleibt', OLD.bezeichnung
      USING ERRCODE = 'ZA007';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER abwesenheit_grund_schutz
  BEFORE UPDATE OR DELETE ON abwesenheit_grund
  FOR EACH ROW EXECUTE FUNCTION abwesenheit_grund_schutz();

INSERT INTO abwesenheit_grund (mandant_id, schluessel, bezeichnung, farbe, gutschrift, gesperrt, reihenfolge)
SELECT m.id, v.schluessel, v.bezeichnung, v.farbe, v.gutschrift, v.gesperrt, v.reihenfolge
FROM mandant m
CROSS JOIN (VALUES
  ('urlaub', 'Urlaub', 'gelb', true, true, 0),
  ('krank', 'krank', 'rot', true, true, 1),
  ('frei', 'frei / Überstunden', 'hellblau', false, true, 2),
  ('fortbildung', 'Fortbildung', 'lila', true, false, 3)
) AS v (schluessel, bezeichnung, farbe, gutschrift, gesperrt, reihenfolge);

-- Neuer Traeger: gleicher Grund wie termin_typ_standard_anlegen (0085) --
-- ohne Startbestand liesse sich weder buchen noch eine Abwesenheit
-- eintragen, und die gesperrten Eintraege muessen von Anfang an da sein.
CREATE FUNCTION listen_startbestand_anlegen() RETURNS trigger AS $$
BEGIN
  INSERT INTO leistungsart (mandant_id, schluessel, bezeichnung, gesperrt, reihenfolge) VALUES
    (NEW.id, 'einzelbetreuung', 'Einzelbetreuung', true, 0),
    (NEW.id, 'gruppenangebot', 'Gruppenangebot', true, 1),
    (NEW.id, 'begleitung', 'Begleitung', false, 2),
    (NEW.id, 'beratung', 'Beratung', false, 3),
    (NEW.id, 'sonstiges', 'Sonstiges', false, 4);
  INSERT INTO abwesenheit_grund (mandant_id, schluessel, bezeichnung, farbe, gutschrift, gesperrt, reihenfolge) VALUES
    (NEW.id, 'urlaub', 'Urlaub', 'gelb', true, true, 0),
    (NEW.id, 'krank', 'krank', 'rot', true, true, 1),
    (NEW.id, 'frei', 'frei / Überstunden', 'hellblau', false, true, 2),
    (NEW.id, 'fortbildung', 'Fortbildung', 'lila', true, false, 3);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER mandant_listen_startbestand
  AFTER INSERT ON mandant
  FOR EACH ROW EXECUTE FUNCTION listen_startbestand_anlegen();

-- ---------------------------------------------------------------------------
-- Bezuege: CHECK-Listen raus, zusammengesetzte Fremdschluessel rein
-- (Regel 1: kein Verweis auf den Eintrag eines anderen Traegers).
-- ---------------------------------------------------------------------------
ALTER TABLE stundenbuchung DROP CONSTRAINT stundenbuchung_leistungsart_check;
ALTER TABLE stundenbuchung ADD CONSTRAINT stundenbuchung_leistungsart_fk
  FOREIGN KEY (leistungsart, mandant_id) REFERENCES leistungsart (schluessel, mandant_id);

ALTER TABLE termin DROP CONSTRAINT termin_stunden_leistungsart_check;
ALTER TABLE termin ADD CONSTRAINT termin_stunden_leistungsart_fk
  FOREIGN KEY (stunden_leistungsart, mandant_id) REFERENCES leistungsart (schluessel, mandant_id);

ALTER TABLE termin_typ DROP CONSTRAINT termin_typ_leistungsart_check;
ALTER TABLE termin_typ ADD CONSTRAINT termin_typ_leistungsart_fk
  FOREIGN KEY (leistungsart, mandant_id) REFERENCES leistungsart (schluessel, mandant_id);

ALTER TABLE abwesenheit DROP CONSTRAINT abwesenheit_art_check;
ALTER TABLE abwesenheit ADD CONSTRAINT abwesenheit_grund_fk
  FOREIGN KEY (art, mandant_id) REFERENCES abwesenheit_grund (schluessel, mandant_id);
