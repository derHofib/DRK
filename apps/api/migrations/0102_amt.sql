-- Aemterliste statt Freitext (Wunsch Dennis 13.12.2026, Konzept
-- project-files/klient-anlage). Bis hierher war das Amt an zwei Stellen
-- frei eingetippt: klient.amt (0008) und kostenuebernahme.amt (0013).
-- Filter, Startseiten-Diagramm, PDF-Platzhalter und Akten-Export zaehlten
-- "Jugendamt Koeln" und "JA Köln" dadurch als zwei Aemter, und die App
-- konnte einen Tippfehler nie korrigieren (klient.amt war nicht im
-- Spalten-GRANT aus 0036).
--
-- Entscheidungen (siehe Konzept, freigegeben 13.12.2026):
--  * Eine Zeile je Amt und Traeger. Doppelte verhindert die DATENBANK ueber
--    einen Vergleichsschluessel (Gross/klein, Leerzeichen, Satzzeichen,
--    ae/ä usw. zaehlen nicht) -- nicht nur die Oberflaeche, sonst legen zwei
--    gleichzeitige "Neu" doch zwei an.
--  * Was sich NICHT sicher automatisch zusammenfuehren laesst ("JA Köln" und
--    "Jugendamt Köln"), bleibt getrennt und wird per Hand zusammengefuehrt.
--    Ein falsch zusammengefuehrtes Amt waere gegenueber Aemtern schwerer zu
--    erklaeren als ein doppeltes.
--  * Zusammengefuehrte Aemter bleiben als Zeile stehen (zusammengefuehrt_in),
--    ihre Bezeichnung wird fruehere Schreibweise des Ziels. Geloescht wird
--    nie: eine Kostenuebernahme ist Nachweis gegenueber dem Amt.
--  * Die alten Textspalten bleiben (nullbar) stehen. Neue Zeilen der App
--    lassen sie leer; gelesen wird nur noch amt_id. Ein BEFORE-INSERT-
--    Trigger loest einen trotzdem uebergebenen Text auf ein Amt auf -- fuer
--    Offline-Warteschlangen alter App-Staende und fuer Testdaten. Ein
--    spaeterer Schritt kann die Spalten entfernen; bis dahin ist der Weg
--    zurueck offen.

--  * ON DELETE CASCADE vom Traeger: Aemter sind Stammdaten des Traegers wie
--    seine Listen. Solange noch eine Klient:in auf ein Amt zeigt, scheitert
--    das Loeschen des Traegers ohnehin an klient.mandant_id.

-- --- Vergleichsschluessel ------------------------------------------------------
-- IMMUTABLE, damit er als generierte Spalte und im eindeutigen Index taugt.
-- Umlaute werden umschrieben statt entfernt: "Köln" und "Koeln" sind
-- dasselbe, "Köln" und "Koln" nicht (das faengt die Aehnlichkeitsfrage ab).
CREATE FUNCTION amt_schluessel(t text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT btrim(regexp_replace(
    replace(replace(replace(replace(lower(coalesce(t, '')), 'ä', 'ae'), 'ö', 'oe'), 'ü', 'ue'), 'ß', 'ss'),
    '[^a-z0-9]+', ' ', 'g'))
$$;

CREATE TABLE amt (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id           uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE,
  bezeichnung          text NOT NULL CHECK (length(btrim(bezeichnung)) BETWEEN 1 AND 200),
  schluessel           text GENERATED ALWAYS AS (amt_schluessel(bezeichnung)) STORED,
  art                  text NOT NULL DEFAULT 'sonstiges'
                         CHECK (art IN ('jugendamt', 'sozialamt', 'jobcenter', 'eingliederungshilfe', 'sonstiges')),
  adresse              text CHECK (length(adresse) <= 500),
  telefon              text CHECK (length(telefon) <= 100),
  email                text CHECK (length(email) <= 200),
  -- Ausgeblendet: nicht mehr fuer NEUE Eintraege waehlbar, bestehende
  -- Zuordnungen bleiben. Loeschen gibt es nicht (siehe oben).
  ausgeblendet_am      timestamptz,
  zusammengefuehrt_in  uuid,
  zusammengefuehrt_am  timestamptz,
  zusammengefuehrt_von uuid,
  erstellt_am          timestamptz NOT NULL DEFAULT now(),
  erstellt_von         uuid,

  UNIQUE (id, mandant_id),
  CHECK (schluessel <> ''),
  CHECK ((zusammengefuehrt_in IS NULL) = (zusammengefuehrt_am IS NULL)),
  CHECK (zusammengefuehrt_in IS DISTINCT FROM id),
  FOREIGN KEY (zusammengefuehrt_in, mandant_id) REFERENCES amt (id, mandant_id),
  FOREIGN KEY (zusammengefuehrt_von, mandant_id) REFERENCES benutzer (id, mandant_id),
  FOREIGN KEY (erstellt_von, mandant_id) REFERENCES benutzer (id, mandant_id)
);

-- Die eigentliche Dublettensperre. Zusammengefuehrte Zeilen sind
-- ausgenommen, sonst koennte das Ziel nie die Schreibweise der Quelle tragen.
CREATE UNIQUE INDEX amt_schluessel_eindeutig ON amt (mandant_id, schluessel) WHERE zusammengefuehrt_in IS NULL;

COMMENT ON TABLE amt IS
  'Aemter je Traeger (0102). Klient:innen und Kostenuebernahmen zeigen per amt_id hierher; Dubletten verhindert amt_schluessel_eindeutig.';

ALTER TABLE amt ENABLE ROW LEVEL SECURITY;
ALTER TABLE amt FORCE ROW LEVEL SECURITY;
CREATE POLICY amt_isolation ON amt
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

REVOKE UPDATE, DELETE ON amt FROM zimmerakte_app;
GRANT UPDATE (bezeichnung, art, adresse, telefon, email, ausgeblendet_am,
              zusammengefuehrt_in, zusammengefuehrt_am, zusammengefuehrt_von)
  ON amt TO zimmerakte_app;

-- Fruehere Schreibweisen: damit die Suche "JA Köln" weiter findet, nachdem
-- es in "Jugendamt Köln" aufgegangen ist, und damit nachvollziehbar bleibt,
-- was frueher einmal eingetippt wurde.
CREATE TABLE amt_schreibweise (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id   uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE,
  amt_id       uuid NOT NULL,
  schreibweise text NOT NULL CHECK (length(btrim(schreibweise)) BETWEEN 1 AND 200),
  schluessel   text GENERATED ALWAYS AS (amt_schluessel(schreibweise)) STORED,
  erstellt_am  timestamptz NOT NULL DEFAULT now(),

  UNIQUE (amt_id, schreibweise),
  FOREIGN KEY (amt_id, mandant_id) REFERENCES amt (id, mandant_id)
);
CREATE INDEX amt_schreibweise_schluessel_idx ON amt_schreibweise (mandant_id, schluessel);

ALTER TABLE amt_schreibweise ENABLE ROW LEVEL SECURITY;
ALTER TABLE amt_schreibweise FORCE ROW LEVEL SECURITY;
CREATE POLICY amt_schreibweise_isolation ON amt_schreibweise
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
-- Beim Zusammenfuehren wandern die Schreibweisen der Quelle zum Ziel.
REVOKE UPDATE, DELETE ON amt_schreibweise FROM zimmerakte_app;
GRANT UPDATE (amt_id) ON amt_schreibweise TO zimmerakte_app;

-- "Sieht doppelt aus" ist eine Vermutung. Wer sie verneint, soll sie nicht
-- jeden Tag wieder sehen: das Paar wird hier vermerkt (kleinere id zuerst).
CREATE TABLE amt_paar_verschieden (
  mandant_id   uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE,
  amt_a        uuid NOT NULL,
  amt_b        uuid NOT NULL,
  markiert_von uuid NOT NULL,
  markiert_am  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (amt_a, amt_b),
  CHECK (amt_a < amt_b),
  FOREIGN KEY (amt_a, mandant_id) REFERENCES amt (id, mandant_id),
  FOREIGN KEY (amt_b, mandant_id) REFERENCES amt (id, mandant_id),
  FOREIGN KEY (markiert_von, mandant_id) REFERENCES benutzer (id, mandant_id)
);
ALTER TABLE amt_paar_verschieden ENABLE ROW LEVEL SECURITY;
ALTER TABLE amt_paar_verschieden FORCE ROW LEVEL SECURITY;
CREATE POLICY amt_paar_verschieden_isolation ON amt_paar_verschieden
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE ON amt_paar_verschieden FROM zimmerakte_app;

-- --- Art aus dem Namen vermuten -----------------------------------------------
-- Dieselben Muster wie artVermuten() in AmtAuswahl.tsx. Nur ein Vorschlag:
-- die Leitung korrigiert unter Typen & Listen → Ämter.
CREATE FUNCTION amt_art_vermuten(t text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN amt_schluessel(t) ~ 'jugendamt|\mja\M' THEN 'jugendamt'
    WHEN amt_schluessel(t) ~ 'sozialamt|sozialhilfe' THEN 'sozialamt'
    WHEN amt_schluessel(t) ~ 'jobcenter|\mjc\M' THEN 'jobcenter'
    WHEN amt_schluessel(t) ~ 'eingliederung|\mlvr\M|\mlwl\M|bezirk' THEN 'eingliederungshilfe'
    ELSE 'sonstiges'
  END
$$;

-- --- Auflösen eines Textes zu einem Amt ----------------------------------------
-- SECURITY INVOKER: laeuft mit den Rechten (und der RLS) des Aufrufers.
-- Reihenfolge: aktives Amt mit gleichem Schluessel, dann fruehere
-- Schreibweise, sonst neu anlegen. ON CONFLICT faengt das gleichzeitige
-- Anlegen derselben Schreibweise ab.
CREATE FUNCTION amt_aufloesen(p_mandant uuid, p_text text) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE
  s text := amt_schluessel(p_text);
  ergebnis uuid;
BEGIN
  IF s = '' THEN
    RAISE EXCEPTION 'Amt darf nicht leer sein' USING ERRCODE = '23514';
  END IF;
  SELECT id INTO ergebnis FROM amt
    WHERE mandant_id = p_mandant AND schluessel = s AND zusammengefuehrt_in IS NULL;
  IF ergebnis IS NOT NULL THEN RETURN ergebnis; END IF;
  -- Nur Schreibweisen aktiver Aemter: beim Zusammenfuehren wandern sie zum
  -- Ziel; was dort schon gleich stand, bleibt an der (stillgelegten) Quelle.
  SELECT sw.amt_id INTO ergebnis FROM amt_schreibweise sw
    JOIN amt a ON a.id = sw.amt_id AND a.zusammengefuehrt_in IS NULL
    WHERE sw.mandant_id = p_mandant AND sw.schluessel = s
    ORDER BY sw.erstellt_am LIMIT 1;
  IF ergebnis IS NOT NULL THEN RETURN ergebnis; END IF;
  INSERT INTO amt (mandant_id, bezeichnung, art)
    VALUES (p_mandant, btrim(regexp_replace(p_text, '\s+', ' ', 'g')), amt_art_vermuten(p_text))
    ON CONFLICT (mandant_id, schluessel) WHERE zusammengefuehrt_in IS NULL DO NOTHING
    RETURNING id INTO ergebnis;
  IF ergebnis IS NULL THEN
    SELECT id INTO ergebnis FROM amt
      WHERE mandant_id = p_mandant AND schluessel = s AND zusammengefuehrt_in IS NULL;
  END IF;
  RETURN ergebnis;
END $$;

-- --- Bestand uebernehmen ---------------------------------------------------------
-- Je Traeger und Schluessel ein Amt; Bezeichnung = haeufigste Schreibweise,
-- bei Gleichstand die zuletzt benutzte.
CREATE TEMP TABLE amt_bestand ON COMMIT DROP AS
SELECT mandant_id, btrim(regexp_replace(amt, '\s+', ' ', 'g')) AS text, erstellt_am
FROM klient WHERE amt_schluessel(amt) <> ''
UNION ALL
SELECT mandant_id, btrim(regexp_replace(amt, '\s+', ' ', 'g')), erstellt_am
FROM kostenuebernahme WHERE amt_schluessel(amt) <> '';

INSERT INTO amt (mandant_id, bezeichnung, art, erstellt_am)
SELECT DISTINCT ON (mandant_id, amt_schluessel(text))
  mandant_id, text,
  -- Art nur geraten, wo der Name es eindeutig sagt; sonst "sonstiges".
  amt_art_vermuten(text),
  min(erstellt_am) OVER (PARTITION BY mandant_id, amt_schluessel(text))
FROM (
  SELECT mandant_id, text, count(*) AS anzahl, max(erstellt_am) AS zuletzt, min(erstellt_am) AS erstellt_am
  FROM amt_bestand GROUP BY mandant_id, text
) x
ORDER BY mandant_id, amt_schluessel(text), anzahl DESC, zuletzt DESC, text;

INSERT INTO amt_schreibweise (mandant_id, amt_id, schreibweise)
SELECT DISTINCT b.mandant_id, a.id, b.text
FROM amt_bestand b
JOIN amt a ON a.mandant_id = b.mandant_id AND a.schluessel = amt_schluessel(b.text)
WHERE b.text <> a.bezeichnung;

-- Kontaktdaten: nur uebernehmen, wenn alle Klient:innen dieses Amts dieselbe
-- Angabe haben. Bei Widerspruch bleibt das Amt leer, die Angaben je
-- Klient:in bleiben ohnehin unangetastet.
UPDATE amt a SET
  adresse = (SELECT CASE WHEN count(DISTINCT btrim(sd.jugendamt_adresse)) = 1 THEN min(btrim(sd.jugendamt_adresse)) END
             FROM klient k JOIN klient_stammdaten sd ON sd.klient_id = k.id
             WHERE k.mandant_id = a.mandant_id AND amt_schluessel(k.amt) = a.schluessel AND btrim(sd.jugendamt_adresse) <> ''),
  telefon = (SELECT CASE WHEN count(DISTINCT btrim(sd.jugendamt_telefon)) = 1 THEN min(btrim(sd.jugendamt_telefon)) END
             FROM klient k JOIN klient_stammdaten sd ON sd.klient_id = k.id
             WHERE k.mandant_id = a.mandant_id AND amt_schluessel(k.amt) = a.schluessel AND btrim(sd.jugendamt_telefon) <> ''),
  email   = (SELECT CASE WHEN count(DISTINCT btrim(sd.jugendamt_email)) = 1 THEN min(btrim(sd.jugendamt_email)) END
             FROM klient k JOIN klient_stammdaten sd ON sd.klient_id = k.id
             WHERE k.mandant_id = a.mandant_id AND amt_schluessel(k.amt) = a.schluessel AND btrim(sd.jugendamt_email) <> '');

-- --- Verweise ------------------------------------------------------------------
ALTER TABLE klient ADD COLUMN amt_id uuid;
ALTER TABLE kostenuebernahme ADD COLUMN amt_id uuid;

UPDATE klient k SET amt_id = a.id FROM amt a
  WHERE a.mandant_id = k.mandant_id AND a.schluessel = amt_schluessel(k.amt);
UPDATE kostenuebernahme ko SET amt_id = a.id FROM amt a
  WHERE a.mandant_id = ko.mandant_id AND a.schluessel = amt_schluessel(ko.amt);

-- Faelle mit leerem Text (gab es per CHECK nicht, aber sicher ist sicher)
-- bekommen ein sichtbares Platzhalter-Amt statt eines NULL.
UPDATE klient k SET amt_id = amt_aufloesen(k.mandant_id, 'Amt unbekannt') WHERE amt_id IS NULL;
UPDATE kostenuebernahme ko SET amt_id = amt_aufloesen(ko.mandant_id, 'Amt unbekannt') WHERE amt_id IS NULL;

ALTER TABLE klient ALTER COLUMN amt_id SET NOT NULL,
  ADD CONSTRAINT klient_amt_fk FOREIGN KEY (amt_id, mandant_id) REFERENCES amt (id, mandant_id),
  ALTER COLUMN amt DROP NOT NULL;
ALTER TABLE kostenuebernahme ALTER COLUMN amt_id SET NOT NULL,
  ADD CONSTRAINT kostenuebernahme_amt_fk FOREIGN KEY (amt_id, mandant_id) REFERENCES amt (id, mandant_id),
  ALTER COLUMN amt DROP NOT NULL;
CREATE INDEX klient_amt_idx ON klient (amt_id);
CREATE INDEX kostenuebernahme_amt_idx ON kostenuebernahme (amt_id);

COMMENT ON COLUMN klient.amt IS
  'Bis 0102 das Amt als Freitext. Wird nicht mehr gelesen (siehe amt_id); neue Zeilen der App lassen es leer.';
COMMENT ON COLUMN kostenuebernahme.amt IS
  'Bis 0102 das Amt als Freitext. Wird nicht mehr gelesen (siehe amt_id); neue Zeilen der App lassen es leer.';

CREATE FUNCTION amt_aus_text() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.amt_id IS NULL AND NEW.amt IS NOT NULL THEN
    NEW.amt_id := amt_aufloesen(NEW.mandant_id, NEW.amt);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER klient_amt_aus_text BEFORE INSERT ON klient
  FOR EACH ROW EXECUTE FUNCTION amt_aus_text();
CREATE TRIGGER kostenuebernahme_amt_aus_text BEFORE INSERT ON kostenuebernahme
  FOR EACH ROW EXECUTE FUNCTION amt_aus_text();

-- --- Aendern -------------------------------------------------------------------
-- Klient:in: Amt und Aktenzeichen werden korrigierbar (Zustaendigkeits-
-- wechsel, Tippfehler). GRANT ergaenzt die Spaltenliste aus 0036.
GRANT UPDATE (amt_id, aktenzeichen) ON klient TO zimmerakte_app;

-- Jede Aenderung landet per Trigger in einer Historie (Muster 0078): die
-- Nachvollziehbarkeit haengt an der Datenbank, nicht am Anwendungscode.
CREATE TABLE klient_zuordnung_aenderung (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id    uuid NOT NULL REFERENCES mandant(id),
  klient_id     uuid NOT NULL,
  feld          text NOT NULL CHECK (feld IN ('amt', 'aktenzeichen')),
  vorher        text NOT NULL,
  nachher       text NOT NULL,
  geaendert_von uuid,
  geaendert_am  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (klient_id, mandant_id) REFERENCES klient (id, mandant_id),
  FOREIGN KEY (geaendert_von, mandant_id) REFERENCES benutzer (id, mandant_id)
);
CREATE INDEX klient_zuordnung_aenderung_klient_idx ON klient_zuordnung_aenderung (klient_id, geaendert_am);
ALTER TABLE klient_zuordnung_aenderung ENABLE ROW LEVEL SECURITY;
ALTER TABLE klient_zuordnung_aenderung FORCE ROW LEVEL SECURITY;
CREATE POLICY klient_zuordnung_aenderung_isolation ON klient_zuordnung_aenderung
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE INSERT, UPDATE, DELETE ON klient_zuordnung_aenderung FROM zimmerakte_app;

-- SECURITY DEFINER nur, weil die App selbst nicht in die Historie schreiben
-- darf (sonst koennte sie sie auch faelschen). Der Mandant kommt aus der
-- geaenderten Zeile, die die App nur unter ihrer RLS aendern konnte.
-- Beim Zusammenfuehren (Amt der Quelle -> Ziel) wird nichts vermerkt: das
-- ist eine Korrektur der Schreibweise, kein Zustaendigkeitswechsel.
CREATE FUNCTION klient_zuordnung_protokollieren() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  wer uuid := nullif(current_setting('app.benutzer_id', true), '')::uuid;
BEGIN
  IF NEW.amt_id IS DISTINCT FROM OLD.amt_id
     AND NOT EXISTS (SELECT 1 FROM amt WHERE id = OLD.amt_id AND zusammengefuehrt_in = NEW.amt_id) THEN
    INSERT INTO klient_zuordnung_aenderung (mandant_id, klient_id, feld, vorher, nachher, geaendert_von)
    VALUES (NEW.mandant_id, NEW.id, 'amt',
            (SELECT bezeichnung FROM amt WHERE id = OLD.amt_id),
            (SELECT bezeichnung FROM amt WHERE id = NEW.amt_id), wer);
  END IF;
  IF NEW.aktenzeichen IS DISTINCT FROM OLD.aktenzeichen THEN
    INSERT INTO klient_zuordnung_aenderung (mandant_id, klient_id, feld, vorher, nachher, geaendert_von)
    VALUES (NEW.mandant_id, NEW.id, 'aktenzeichen', OLD.aktenzeichen, NEW.aktenzeichen, wer);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klient_zuordnung_protokollieren() FROM PUBLIC;

-- Nach dem Anonymisieren sind Aktenzeichen und Amt die einzige verbliebene
-- administrative Referenz (0027): dort bleiben sie fest wie bisher. Nur das
-- Zusammenfuehren von Aemtern darf das Amt noch umhaengen.
CREATE FUNCTION klient_zuordnung_nach_anonymisierung_fest() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.anonymisiert_am IS NOT NULL AND (
       NEW.aktenzeichen IS DISTINCT FROM OLD.aktenzeichen
       OR (NEW.amt_id IS DISTINCT FROM OLD.amt_id
           AND NOT EXISTS (SELECT 1 FROM amt WHERE id = OLD.amt_id AND zusammengefuehrt_in = NEW.amt_id))) THEN
    RAISE EXCEPTION 'Aktenzeichen und Amt einer anonymisierten Klient:in bleiben unverändert.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER klient_zuordnung_fest BEFORE UPDATE OF amt_id, aktenzeichen ON klient
  FOR EACH ROW EXECUTE FUNCTION klient_zuordnung_nach_anonymisierung_fest();
CREATE TRIGGER klient_zuordnung_protokoll AFTER UPDATE OF amt_id, aktenzeichen ON klient
  FOR EACH ROW EXECUTE FUNCTION klient_zuordnung_protokollieren();

-- Kostenuebernahme bleibt inhaltlich unveraenderlich (0020): amt_id darf sich
-- NUR auf das Amt aendern, in das das bisherige zusammengefuehrt wurde.
GRANT UPDATE (amt_id) ON kostenuebernahme TO zimmerakte_app;
CREATE FUNCTION kostenuebernahme_amt_nur_zusammenfuehren() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.amt_id IS DISTINCT FROM OLD.amt_id
     AND NOT EXISTS (SELECT 1 FROM amt WHERE id = OLD.amt_id AND zusammengefuehrt_in = NEW.amt_id) THEN
    RAISE EXCEPTION 'Das Amt einer Kostenübernahme ändert sich nur beim Zusammenführen von Ämtern.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kostenuebernahme_amt_unveraenderlich BEFORE UPDATE OF amt_id ON kostenuebernahme
  FOR EACH ROW EXECUTE FUNCTION kostenuebernahme_amt_nur_zusammenfuehren();

-- --- Recht ------------------------------------------------------------------------
-- Neues Recht klienten.aemter-verwalten (umbenennen, Kontakt, ausblenden,
-- zusammenfuehren). Start: wer Klient:innen anonymisieren darf, also die
-- Leitungen. Neue Aemter beim Anlegen darf jede:r mit klienten.anlegen.
INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt)
SELECT r.mandant_id, r.account_typ_id, 'klienten', 'aemter-verwalten', r.scope, r.erlaubt
FROM account_typ_recht r
WHERE r.modul = 'klienten' AND r.aktion = 'anonymisieren'
ON CONFLICT (account_typ_id, modul, aktion) DO NOTHING;
