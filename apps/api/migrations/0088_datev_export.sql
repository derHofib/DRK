-- DATEV-Export des Kassenbuchs (Konzept datev-export/konzept-datev-export.md,
-- freigegeben von Dennis am 30.11.2026). Die Buchhaltung bzw. Steuerkanzlei
-- bekommt je Monat einen Buchungsstapel im DATEV-Format (EXTF) plus Belege,
-- ohne Vertrag mit DATEV. Eine direkte Schnittstelle (DATEVconnect) ist
-- spaeter moeglich und baut auf denselben Einstellungen auf.
--
-- Vier Teile:
--  1. datev_einstellung   -- eine Zeile je Traeger (Berater-/Mandantennummer usw.)
--  2. datev_kassenkonto   -- Standort -> Kassenkonto
--     datev_typkonto      -- Kassenbuch-Typ -> Gegenkonto (+ BU-Schluessel)
--  3. datev_export        -- jeder erzeugte Stapel, unveraenderlich, mit Datei
--  4. datev_export_position -- welche Buchung in welchem Stapel war
--
-- Warum ein Journal statt einer Sperre: Ein exportierter Monat wird in
-- hecaso NICHT fuer Buchungen gesperrt -- im Alltag muss man nachtragen
-- koennen. Stattdessen haelt datev_export_position fest, welche Buchung
-- schon an DATEV ging. Neu erfasste Buchungen in einem exportierten Monat
-- gehen in einen Nachtrag; eine nach dem Export stornierte Buchung geht als
-- Gegenbuchung hinterher (die Originalzeile ist in DATEV festgeschrieben).
-- Dass nichts doppelt uebertragen wird, garantiert der eindeutige Index auf
-- (kassenbuchung_id, art) -- nicht der Code.
--
-- Konten als Spalten an kassenbuchung_typ waeren kuerzer, aber dann truege der
-- Kassenbuch-Typ Buchhaltungswissen, und das spaltenscharfe UPDATE-Recht dort
-- (Typen verwalten) waere zugleich ein Recht auf die Kontenzuordnung. Eigene
-- Tabellen = eigenes Recht.

-- ---------------------------------------------------------------------------
-- 1. Einstellungen
-- ---------------------------------------------------------------------------
CREATE TABLE datev_einstellung (
  mandant_id         uuid PRIMARY KEY REFERENCES mandant(id) ON DELETE CASCADE,
  -- Grenzen aus der DATEV-Formatbeschreibung: Berater 1001..9999999,
  -- Mandant 1..99999. NULL = noch nicht eingetragen (Export gesperrt).
  beraternummer      integer CHECK (beraternummer BETWEEN 1001 AND 9999999),
  mandantennummer    integer CHECK (mandantennummer BETWEEN 1 AND 99999),
  -- Nur der Monat: ein Wirtschaftsjahr beginnt immer am Ersten.
  wj_beginn_monat    smallint NOT NULL DEFAULT 1 CHECK (wj_beginn_monat BETWEEN 1 AND 12),
  -- Nur fuer Vorschlaege in der Oberflaeche und das SKR-Feld im Dateikopf;
  -- die Konten selbst bleiben frei, viele Verbaende haben eigene Kontenplaene.
  kontenrahmen       text NOT NULL DEFAULT 'skr04' CHECK (kontenrahmen IN ('skr03', 'skr04', 'skr49', 'eigener')),
  sachkontenlaenge   smallint NOT NULL DEFAULT 4 CHECK (sachkontenlaenge BETWEEN 4 AND 8),
  diktatkuerzel      text CHECK (diktatkuerzel ~ '^[A-Za-z0-9]{1,2}$'),
  -- Was die Buchhaltung ueber Klient:innen erfaehrt (Sozialdaten, § 67 SGB X):
  -- Standard nur das Aktenzeichen. Fuer die Kasse braucht sie keinen Namen.
  namensregel        text NOT NULL DEFAULT 'aktenzeichen' CHECK (namensregel IN ('aktenzeichen', 'initialen', 'name')),
  kost2_aktenzeichen boolean NOT NULL DEFAULT false,
  festschreiben      boolean NOT NULL DEFAULT true,
  geaendert_von      uuid REFERENCES benutzer(id),
  geaendert_am       timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE datev_einstellung ENABLE ROW LEVEL SECURITY;
ALTER TABLE datev_einstellung FORCE ROW LEVEL SECURITY;
CREATE POLICY datev_einstellung_isolation ON datev_einstellung
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
-- mandant_id ist der Schluessel und darf sich nie aendern; geloescht wird die
-- Zeile nie (nur mit dem Mandanten per CASCADE).
REVOKE UPDATE, DELETE ON datev_einstellung FROM zimmerakte_app;
GRANT UPDATE (beraternummer, mandantennummer, wj_beginn_monat, kontenrahmen, sachkontenlaenge,
              diktatkuerzel, namensregel, kost2_aktenzeichen, festschreiben, geaendert_von, geaendert_am)
  ON datev_einstellung TO zimmerakte_app;

-- ---------------------------------------------------------------------------
-- 2. Kontenzuordnung
-- ---------------------------------------------------------------------------
-- Zusammengesetzte FKs (CLAUDE.md Regel 1): ein Kassenkonto darf nur auf einen
-- Standort desselben Traegers zeigen. standort_id_mandant_uq stammt aus 0076.
CREATE TABLE datev_kassenkonto (
  standort_id uuid PRIMARY KEY,
  mandant_id  uuid NOT NULL REFERENCES mandant(id),
  -- Bis 9 Stellen laut Format; die passende Laenge prueft die Vorpruefung
  -- gegen die Sachkontenlaenge, weil die sich spaeter noch aendern kann.
  konto       integer NOT NULL CHECK (konto BETWEEN 1 AND 999999999),
  FOREIGN KEY (standort_id, mandant_id) REFERENCES standort (id, mandant_id) ON DELETE CASCADE
);
ALTER TABLE datev_kassenkonto ENABLE ROW LEVEL SECURITY;
ALTER TABLE datev_kassenkonto FORCE ROW LEVEL SECURITY;
CREATE POLICY datev_kassenkonto_isolation ON datev_kassenkonto
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE ON datev_kassenkonto FROM zimmerakte_app;
GRANT UPDATE (konto) ON datev_kassenkonto TO zimmerakte_app;

ALTER TABLE kassenbuchung_typ ADD CONSTRAINT kassenbuchung_typ_id_mandant_uq UNIQUE (id, mandant_id);

CREATE TABLE datev_typkonto (
  typ_id        uuid PRIMARY KEY,
  mandant_id    uuid NOT NULL REFERENCES mandant(id),
  gegenkonto    integer NOT NULL CHECK (gegenkonto BETWEEN 1 AND 999999999),
  -- BU-Schluessel: bis 4 Zeichen, meist leer (Kasse/Verwahrgeld ohne Steuer).
  bu_schluessel text CHECK (bu_schluessel ~ '^[0-9]{1,4}$'),
  FOREIGN KEY (typ_id, mandant_id) REFERENCES kassenbuchung_typ (id, mandant_id) ON DELETE CASCADE
);
ALTER TABLE datev_typkonto ENABLE ROW LEVEL SECURITY;
ALTER TABLE datev_typkonto FORCE ROW LEVEL SECURITY;
CREATE POLICY datev_typkonto_isolation ON datev_typkonto
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE ON datev_typkonto FROM zimmerakte_app;
GRANT UPDATE (gegenkonto, bu_schluessel) ON datev_typkonto TO zimmerakte_app;

-- ---------------------------------------------------------------------------
-- 3. Exporte
-- ---------------------------------------------------------------------------
CREATE TABLE datev_export (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id       uuid NOT NULL REFERENCES mandant(id),
  nummer           integer NOT NULL,
  -- Erster Tag des Monats. Ein Stapel = genau ein Monat: DATEV speichert im
  -- Belegdatum nur TTMM, das Jahr steht im Kopf, und ein Stapel darf kein
  -- Wirtschaftsjahr ueberschreiten.
  monat            date NOT NULL CHECK (extract(day FROM monat) = 1),
  art              text NOT NULL CHECK (art IN ('monat', 'nachtrag')),
  nachtrag_nr      smallint CHECK ((art = 'monat') = (nachtrag_nr IS NULL) AND (nachtrag_nr IS NULL OR nachtrag_nr >= 1)),
  anzahl_buchungen integer NOT NULL,
  umsatz_cent      bigint NOT NULL,
  -- Die ZIP-Datei wie ausgeliefert. Ein spaeterer Download liefert dieselben
  -- Bytes, auch wenn sich Einstellungen oder Stammdaten inzwischen geaendert
  -- haben -- genau das ist der Nachweis, was die Buchhaltung bekommen hat.
  datei            bytea NOT NULL,
  datei_hash       text NOT NULL, -- sha256, hex
  dateiname        text NOT NULL,
  einstellungen    jsonb NOT NULL, -- Schnappschuss zum Zeitpunkt des Exports
  erstellt_von     uuid NOT NULL REFERENCES benutzer(id),
  erstellt_am      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, mandant_id),
  UNIQUE (mandant_id, nummer)
);
-- Ein Monat wird genau einmal als "Monat" exportiert; alles danach ist ein
-- Nachtrag mit eigener, fortlaufender Nummer.
CREATE UNIQUE INDEX datev_export_monat_einmal ON datev_export (mandant_id, monat) WHERE art = 'monat';
CREATE UNIQUE INDEX datev_export_nachtrag_eindeutig ON datev_export (mandant_id, monat, nachtrag_nr) WHERE art = 'nachtrag';
ALTER TABLE datev_export ENABLE ROW LEVEL SECURITY;
ALTER TABLE datev_export FORCE ROW LEVEL SECURITY;
CREATE POLICY datev_export_isolation ON datev_export
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE, DELETE ON datev_export FROM zimmerakte_app;

-- Lueckenlose Nummer DX-0001 je Traeger. Anders als die Belegnummer (0059)
-- vergibt nicht ein Zaehler-Trigger die Nummer, sondern der Service: sie steht
-- im Dateinamen und im Protokoll INNERHALB der Datei, und die Datei muss beim
-- INSERT schon fertig sein (UPDATE ist entzogen). Der Service serialisiert
-- Exporte eines Traegers per pg_advisory_xact_lock; dieser Trigger ist die
-- harte Grenze darunter: jede andere Nummer als "bisher hoechste + 1" wird
-- abgewiesen, eine Luecke kann so auch ein Fehler im Code nicht erzeugen.
CREATE FUNCTION datev_export_nummer_pruefen() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  erwartet integer;
BEGIN
  SELECT COALESCE(max(nummer), 0) + 1 INTO erwartet FROM datev_export WHERE mandant_id = NEW.mandant_id;
  IF NEW.nummer <> erwartet THEN
    RAISE EXCEPTION 'DATEV-Exportnummer % ist nicht die naechste (%)', NEW.nummer, erwartet;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER datev_export_nummer
  BEFORE INSERT ON datev_export
  FOR EACH ROW EXECUTE FUNCTION datev_export_nummer_pruefen();

-- ---------------------------------------------------------------------------
-- 4. Positionen (das Journal)
-- ---------------------------------------------------------------------------
ALTER TABLE kassenbuchung ADD CONSTRAINT kassenbuchung_id_mandant_uq UNIQUE (id, mandant_id);

CREATE TABLE datev_export_position (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id       uuid NOT NULL REFERENCES mandant(id),
  export_id        uuid NOT NULL,
  kassenbuchung_id uuid NOT NULL,
  -- buchung = die Buchung selbst; storno = Gegenbuchung, weil die Buchung
  -- NACH ihrem Export storniert wurde.
  art              text NOT NULL CHECK (art IN ('buchung', 'storno')),
  -- Was tatsaechlich in der Datei stand. Die Zuordnung des Standorts haengt an
  -- der Belegung am Buchungstag und die Konten an den Einstellungen; beides
  -- kann sich spaeter aendern. Eine Gegenbuchung muss aber exakt die Konten
  -- der Originalzeile treffen.
  standort_id      uuid NOT NULL,
  konto            integer NOT NULL,
  gegenkonto       integer NOT NULL,
  betrag_cent      integer NOT NULL,
  FOREIGN KEY (export_id, mandant_id) REFERENCES datev_export (id, mandant_id),
  FOREIGN KEY (kassenbuchung_id, mandant_id) REFERENCES kassenbuchung (id, mandant_id),
  FOREIGN KEY (standort_id, mandant_id) REFERENCES standort (id, mandant_id)
);
-- Die eigentliche Garantie gegen doppelte Uebertragung: jede Buchung hoechstens
-- einmal als Buchung und hoechstens einmal als Storno.
CREATE UNIQUE INDEX datev_export_position_einmal ON datev_export_position (kassenbuchung_id, art);
CREATE INDEX datev_export_position_export_idx ON datev_export_position (export_id);
ALTER TABLE datev_export_position ENABLE ROW LEVEL SECURITY;
ALTER TABLE datev_export_position FORCE ROW LEVEL SECURITY;
CREATE POLICY datev_export_position_isolation ON datev_export_position
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE, DELETE ON datev_export_position FROM zimmerakte_app;

-- Ein Storno kann nur hinterher gehen, wenn die Buchung selbst schon
-- uebertragen wurde -- sonst stuende in DATEV eine Gegenbuchung ohne Original.
CREATE FUNCTION datev_export_position_storno_pruefen() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.art = 'storno' AND NOT EXISTS (
    SELECT 1 FROM datev_export_position
    WHERE kassenbuchung_id = NEW.kassenbuchung_id AND art = 'buchung'
  ) THEN
    RAISE EXCEPTION 'DATEV-Storno ohne vorher uebertragene Buchung (%)', NEW.kassenbuchung_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER datev_export_position_storno_pruefen
  BEFORE INSERT ON datev_export_position
  FOR EACH ROW EXECUTE FUNCTION datev_export_position_storno_pruefen();

-- ---------------------------------------------------------------------------
-- Rechte (Registry: modul "buchhaltung")
-- ---------------------------------------------------------------------------
-- Startwerte: Einstellungen wie die Buchungstypen (wer das Kassenbuch
-- einrichtet, richtet auch die Konten ein); Export wie die Storno-
-- Entscheidung (Leitung mit Verantwortung fuer das Kassenbuch). Beides in der
-- Rechtematrix frei aenderbar, ist_vollzugriff hat es ohnehin.
INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt)
SELECT r.mandant_id, r.account_typ_id, 'buchhaltung', 'einstellen', r.scope, r.erlaubt
FROM account_typ_recht r
WHERE r.modul = 'kassenbuch' AND r.aktion = 'typen-verwalten'
ON CONFLICT (account_typ_id, modul, aktion) DO NOTHING;

INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt)
SELECT r.mandant_id, r.account_typ_id, 'buchhaltung', 'datev-export', r.scope, r.erlaubt
FROM account_typ_recht r
WHERE r.modul = 'kassenbuch' AND r.aktion = 'storno-entscheiden'
ON CONFLICT (account_typ_id, modul, aktion) DO NOTHING;
