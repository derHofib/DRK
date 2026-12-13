-- Mehr Angaben beim Anlegen eines Zimmers (Wunsch Dennis, 13.12.2026: "Für
-- ein Zimmer brauche ich mehr Details beim Anlegen"; Konzept
-- /mnt/project-files/zimmer-anlage/konzept-zimmer-anlage.md, freigegeben
-- 13.12.2026 mit allen Empfehlungen).
--
-- Bisher kannte zimmer nur Nummer, Etage, Kapazitaet, eigene Anschrift und
-- aktiv. Dazu kommen Art, Bezeichnung, Groesse, Barrierefreiheit,
-- Schluessel, Hinweise und Merkmale (Liste je Traeger). Inventar, Zaehler,
-- Miete und Fotos folgen in 0111.
--
-- Der Status bleibt abgeleitet (Regel 4) -- keine Spalte dafuer.

-- ---------------------------------------------------------------------------
-- Angaben am Zimmer
-- ---------------------------------------------------------------------------
-- art steuert nur, was die Oberflaeche abfragt (Zaehler und Miete nur bei
-- Wohnung). Feste Liste wie die Angebotsform am Standort (0079): Filter und
-- Auswertungen brauchen verlaessliche Werte. Gemeinschaftsraeume bleiben
-- bewusst standort_raum (0051), weil sie nicht in die Platzzaehlung gehoeren.
--
-- barrierefreiheit: dieselben drei Werte wie am Standort (0079), damit
-- "barrierefrei" an beiden Stellen dasselbe heisst.
--
-- schluessel_kennung beschreibt den Schluessel ("Schliessplan Nr. 14"),
-- NIE einen Code: Tuer-, Tresor- und Alarmcodes stehen bewusst nirgends in
-- der Zimmerakte (Entscheidung Standort-Steckbrief, 0079) -- den
-- Steckbrief sieht jede:r mit Sicht auf den Standort, auch am Handy.
ALTER TABLE zimmer
  ADD COLUMN art                      text NOT NULL DEFAULT 'zimmer'
    CHECK (art IN ('zimmer', 'appartement', 'wohnung')),
  ADD COLUMN bezeichnung              text CHECK (length(bezeichnung) <= 80),
  ADD COLUMN flaeche_qm               numeric(6,1) CHECK (flaeche_qm > 0 AND flaeche_qm < 10000),
  ADD COLUMN barrierefreiheit         text CHECK (barrierefreiheit IN ('barrierefrei', 'teilweise', 'nicht')),
  ADD COLUMN barrierefreiheit_hinweis text CHECK (length(barrierefreiheit_hinweis) <= 300),
  ADD COLUMN schluessel_anzahl        integer CHECK (schluessel_anzahl BETWEEN 0 AND 99),
  ADD COLUMN schluessel_kennung       text CHECK (length(schluessel_kennung) <= 80),
  ADD COLUMN hinweise                 text CHECK (length(hinweise) <= 2000);

-- ---------------------------------------------------------------------------
-- Nummer ohne Schreibvarianten
-- ---------------------------------------------------------------------------
-- "104", "Zimmer 104", "Zi. 104" und " 104 " sind dasselbe Zimmer. Bisher
-- verhinderte UNIQUE (standort_id, nummer) nur die exakt gleiche Schreibweise
-- -- und das auch fuer DEAKTIVIERTE Zimmer: wer Zimmer 104 nach einer
-- Renovierung neu anlegen wollte, bekam "gibt es bereits" und sah das Zimmer
-- nirgends. Jetzt entscheidet ein Vergleichsschluessel, und die Oberflaeche
-- bietet beim Treffer auf ein deaktiviertes Zimmer an, es wieder zu
-- aktivieren (Belegungsverlauf bleibt an einem Zimmer).
--
-- Bewusst NICHT entfernt: Punkte und Bindestriche. "1.01" und "101" koennen
-- in einem Haus verschiedene Zimmer sein.
CREATE FUNCTION zimmer_nummer_schluessel(nummer text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT lower(regexp_replace(
    regexp_replace(btrim(nummer), '^(zimmer|zi\.|zi|raum|nr\.|nr)\s*', '', 'i'),
    '\s+', '', 'g'))
$$;

ALTER TABLE zimmer ADD COLUMN nummer_schluessel text
  GENERATED ALWAYS AS (zimmer_nummer_schluessel(nummer)) STORED;

-- Altbestand: Gibt es in einem Standort schon zwei Zimmer, die nur in der
-- Schreibweise verschieden sind ("101" und "Zimmer 101"), wuerde der neue
-- eindeutige Index die Migration abbrechen. Umbenennen geht hier nicht (wir
-- wissen nicht, welches gemeint ist). Deshalb werden alle ausser dem
-- aeltesten markiert und vom Index ausgenommen; die App kann die Markierung
-- nicht setzen (kein UPDATE-Recht), neue Zimmer fallen also immer unter den
-- Index.
ALTER TABLE zimmer ADD COLUMN nummer_doppelt_bestand boolean NOT NULL DEFAULT false;
UPDATE zimmer z SET nummer_doppelt_bestand = true
WHERE EXISTS (
  SELECT 1 FROM zimmer a
  WHERE a.standort_id = z.standort_id
    AND a.nummer_schluessel = z.nummer_schluessel
    AND (a.erstellt_am, a.id) < (z.erstellt_am, z.id)
);

ALTER TABLE zimmer DROP CONSTRAINT zimmer_standort_id_nummer_key;
CREATE UNIQUE INDEX zimmer_nummer_je_standort
  ON zimmer (standort_id, nummer_schluessel)
  WHERE NOT nummer_doppelt_bestand;

-- Spaltenscharf wie seit 0022/0023/0032/0079: neue Spalten erben kein
-- UPDATE-Recht. art darf sich aendern (aus einem Zimmer wird ein
-- Appartement). kapazitaet bleibt aussen vor -- die aendert nur die
-- Bestaetigung eines Antrags (0032, Vier-Augen).
GRANT UPDATE (art, bezeichnung, flaeche_qm, barrierefreiheit, barrierefreiheit_hinweis,
              schluessel_anzahl, schluessel_kennung, hinweise)
  ON zimmer TO zimmerakte_app;

-- ---------------------------------------------------------------------------
-- Merkmale: Liste je Traeger
-- ---------------------------------------------------------------------------
-- Frei anlegbar wie Leistungsarten (0092), aber ohne gesperrte Eintraege:
-- an keinem Merkmal haengt Logik. Ein benutztes Merkmal laesst sich nicht
-- loeschen (Fremdschluessel), nur ausblenden -- dann bleibt es an den
-- Zimmern stehen, wird aber fuer neue nicht mehr angeboten.
CREATE TABLE zimmer_merkmal (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id   uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE,
  bezeichnung  text NOT NULL CHECK (length(btrim(bezeichnung)) BETWEEN 1 AND 40),
  aktiv        boolean NOT NULL DEFAULT true,
  reihenfolge  integer NOT NULL DEFAULT 0,
  erstellt_am  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, mandant_id)
);
CREATE UNIQUE INDEX zimmer_merkmal_bezeichnung_je_mandant
  ON zimmer_merkmal (mandant_id, lower(btrim(bezeichnung)));

ALTER TABLE zimmer_merkmal ENABLE ROW LEVEL SECURITY;
ALTER TABLE zimmer_merkmal FORCE ROW LEVEL SECURITY;
CREATE POLICY zimmer_merkmal_isolation ON zimmer_merkmal
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

REVOKE UPDATE ON zimmer_merkmal FROM zimmerakte_app;
GRANT UPDATE (bezeichnung, aktiv, reihenfolge) ON zimmer_merkmal TO zimmerakte_app;

-- Zusammengesetzte Fremdschluessel auf beide Seiten (Regel 1): weder ein
-- fremdes Zimmer noch ein fremdes Merkmal. zimmer (id, mandant_id) ist seit
-- 0098 eindeutig.
CREATE TABLE zimmer_merkmal_zuordnung (
  mandant_id  uuid NOT NULL REFERENCES mandant(id),
  zimmer_id   uuid NOT NULL,
  merkmal_id  uuid NOT NULL,
  PRIMARY KEY (zimmer_id, merkmal_id),
  FOREIGN KEY (zimmer_id, mandant_id) REFERENCES zimmer (id, mandant_id),
  FOREIGN KEY (merkmal_id, mandant_id) REFERENCES zimmer_merkmal (id, mandant_id)
);
CREATE INDEX zimmer_merkmal_zuordnung_merkmal ON zimmer_merkmal_zuordnung (merkmal_id);

ALTER TABLE zimmer_merkmal_zuordnung ENABLE ROW LEVEL SECURITY;
ALTER TABLE zimmer_merkmal_zuordnung FORCE ROW LEVEL SECURITY;
CREATE POLICY zimmer_merkmal_zuordnung_isolation ON zimmer_merkmal_zuordnung
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

-- Aendern = entfernen und neu setzen.
REVOKE UPDATE ON zimmer_merkmal_zuordnung FROM zimmerakte_app;

-- Startbestand (Konzept, offene Frage 4): sieben Merkmale, die fast jeder
-- Traeger braucht. Alle frei umbenennbar und ausblendbar.
CREATE FUNCTION zimmer_merkmal_startbestand(p_mandant uuid) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO zimmer_merkmal (mandant_id, bezeichnung, reihenfolge)
  SELECT p_mandant, v.bezeichnung, v.reihenfolge
  FROM (VALUES
    ('Eigenes Bad', 0), ('Küchenzeile', 1), ('Balkon', 2), ('Möbliert', 3),
    ('Rauchmelder', 4), ('Fernsehanschluss', 5), ('WLAN', 6)
  ) AS v (bezeichnung, reihenfolge)
$$;

SELECT zimmer_merkmal_startbestand(id) FROM mandant;

CREATE FUNCTION zimmer_merkmal_startbestand_neuer_mandant() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM zimmer_merkmal_startbestand(NEW.id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER mandant_zimmer_merkmal_startbestand
  AFTER INSERT ON mandant
  FOR EACH ROW EXECUTE FUNCTION zimmer_merkmal_startbestand_neuer_mandant();
