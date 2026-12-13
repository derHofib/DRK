-- Inventar, Zaehler, Miete und Fotos am Zimmer (Konzept "Neues Zimmer",
-- freigegeben 13.12.2026, Stufe 2). Alle Tabellen haengen ueber einen
-- zusammengesetzten Fremdschluessel an zimmer (id, mandant_id) (Regel 1) und
-- haben RLS mit FORCE.

-- ---------------------------------------------------------------------------
-- Inventar
-- ---------------------------------------------------------------------------
-- Ausmustern statt loeschen: das Inventar ist die Grundlage fuer eine
-- spaetere Uebergabe beim Einzug und Auszug. Ein geloeschter Gegenstand
-- liesse nicht mehr nachvollziehen, was bei einem Einzug im Zimmer stand.
-- Zustand als feste Stufen (Konzept, offene Frage 6), damit er bei der
-- Uebergabe vergleichbar ist.
CREATE TABLE zimmer_inventar (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id       uuid NOT NULL REFERENCES mandant(id),
  zimmer_id        uuid NOT NULL,
  bezeichnung      text NOT NULL CHECK (length(btrim(bezeichnung)) BETWEEN 1 AND 80),
  anzahl           integer NOT NULL DEFAULT 1 CHECK (anzahl BETWEEN 1 AND 999),
  zustand          text NOT NULL DEFAULT 'gut' CHECK (zustand IN ('neu', 'gut', 'gebraucht', 'beschaedigt')),
  reihenfolge      integer NOT NULL DEFAULT 0,
  erstellt_am      timestamptz NOT NULL DEFAULT now(),
  erstellt_von     uuid REFERENCES benutzer(id),
  ausgemustert_am  timestamptz,
  FOREIGN KEY (zimmer_id, mandant_id) REFERENCES zimmer (id, mandant_id)
);
CREATE INDEX zimmer_inventar_zimmer ON zimmer_inventar (zimmer_id) WHERE ausgemustert_am IS NULL;

ALTER TABLE zimmer_inventar ENABLE ROW LEVEL SECURITY;
ALTER TABLE zimmer_inventar FORCE ROW LEVEL SECURITY;
CREATE POLICY zimmer_inventar_isolation ON zimmer_inventar
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

REVOKE UPDATE, DELETE ON zimmer_inventar FROM zimmerakte_app;
GRANT UPDATE (bezeichnung, anzahl, zustand, reihenfolge, ausgemustert_am) ON zimmer_inventar TO zimmerakte_app;

-- ---------------------------------------------------------------------------
-- Zaehler und Zaehlerstaende
-- ---------------------------------------------------------------------------
-- Ein Zaehler je Art und Zimmer (Konzept: nur bei Wohnungen; das prueft der
-- Service, die Datenbank haelt nur die Struktur). Die Nummer darf sich
-- aendern (Zaehlertausch, Tippfehler), die Art nicht.
CREATE TABLE zimmer_zaehler (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id  uuid NOT NULL REFERENCES mandant(id),
  zimmer_id   uuid NOT NULL,
  art         text NOT NULL CHECK (art IN ('strom', 'wasser_kalt', 'wasser_warm', 'heizung', 'gas')),
  nummer      text CHECK (length(nummer) <= 60),
  erstellt_am timestamptz NOT NULL DEFAULT now(),
  UNIQUE (zimmer_id, art),
  UNIQUE (id, mandant_id),
  FOREIGN KEY (zimmer_id, mandant_id) REFERENCES zimmer (id, mandant_id)
);

ALTER TABLE zimmer_zaehler ENABLE ROW LEVEL SECURITY;
ALTER TABLE zimmer_zaehler FORCE ROW LEVEL SECURITY;
CREATE POLICY zimmer_zaehler_isolation ON zimmer_zaehler
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

REVOKE UPDATE, DELETE ON zimmer_zaehler FROM zimmerakte_app;
GRANT UPDATE (nummer) ON zimmer_zaehler TO zimmerakte_app;

-- Zaehlerstaende werden NIE geaendert oder geloescht (Regel 5, wie das
-- Kassenbuch): ein Stand ist eine Ablesung zu einem Zeitpunkt, Grundlage
-- fuer Nebenkosten und Auszugsabrechnung. Ein Tippfehler wird durch einen
-- neuen Stand mit Anlass "korrektur" berichtigt; der falsche bleibt sichtbar.
CREATE TABLE zimmer_zaehlerstand (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id    uuid NOT NULL REFERENCES mandant(id),
  zaehler_id    uuid NOT NULL,
  stand         numeric(14,3) NOT NULL CHECK (stand >= 0),
  abgelesen_am  date NOT NULL,
  anlass        text NOT NULL CHECK (anlass IN ('anfang', 'einzug', 'auszug', 'ablesung', 'korrektur')),
  bemerkung     text CHECK (length(bemerkung) <= 300),
  erfasst_von   uuid REFERENCES benutzer(id),
  erfasst_am    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (zaehler_id, mandant_id) REFERENCES zimmer_zaehler (id, mandant_id)
);
CREATE INDEX zimmer_zaehlerstand_zaehler ON zimmer_zaehlerstand (zaehler_id, abgelesen_am DESC);

ALTER TABLE zimmer_zaehlerstand ENABLE ROW LEVEL SECURITY;
ALTER TABLE zimmer_zaehlerstand FORCE ROW LEVEL SECURITY;
CREATE POLICY zimmer_zaehlerstand_isolation ON zimmer_zaehlerstand
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

REVOKE UPDATE, DELETE ON zimmer_zaehlerstand FROM zimmerakte_app;

-- ---------------------------------------------------------------------------
-- Miete (nur Wohnungen, nur mit zimmer.kosten-sehen)
-- ---------------------------------------------------------------------------
-- Als Verlauf mit "gilt ab": eine Mieterhoehung loescht den alten Betrag
-- nicht. Kein UPDATE/DELETE (Regel 5); ein Tippfehler wird durch eine neue
-- Zeile mit demselben gilt_ab ersetzt -- es gilt die zuletzt erfasste.
-- Der Vermieter steht als Text hier und nicht als standort_kontakt: der
-- Standort einer Wohnung im Einzelwohnen ist das Buero des Teams, dessen
-- Kontakte gehoeren zum Buero, nicht zu jeder einzelnen Wohnung.
CREATE TABLE zimmer_miete (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id        uuid NOT NULL REFERENCES mandant(id),
  zimmer_id         uuid NOT NULL,
  kaltmiete_cent    integer NOT NULL CHECK (kaltmiete_cent >= 0),
  nebenkosten_cent  integer NOT NULL DEFAULT 0 CHECK (nebenkosten_cent >= 0),
  gilt_ab           date NOT NULL,
  vermieter         text CHECK (length(vermieter) <= 200),
  vermieter_kontakt text CHECK (length(vermieter_kontakt) <= 200),
  erfasst_von       uuid REFERENCES benutzer(id),
  erfasst_am        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (zimmer_id, mandant_id) REFERENCES zimmer (id, mandant_id)
);
CREATE INDEX zimmer_miete_zimmer ON zimmer_miete (zimmer_id, gilt_ab DESC, erfasst_am DESC);

ALTER TABLE zimmer_miete ENABLE ROW LEVEL SECURITY;
ALTER TABLE zimmer_miete FORCE ROW LEVEL SECURITY;
CREATE POLICY zimmer_miete_isolation ON zimmer_miete
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

REVOKE UPDATE, DELETE ON zimmer_miete FROM zimmerakte_app;

-- Geschaeftsdaten des Traegers, keine Personendaten: standardmaessig alle
-- Account-Typen, die Zimmer bearbeiten duerfen (Leitungen). Der Mandant
-- vergibt es danach frei in der Matrix.
INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt)
SELECT r.mandant_id, r.account_typ_id, 'zimmer', 'kosten-sehen', r.scope, r.erlaubt
FROM account_typ_recht r
WHERE r.modul = 'zimmer' AND r.aktion = 'bearbeiten'
ON CONFLICT (account_typ_id, modul, aktion) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Fotos
-- ---------------------------------------------------------------------------
-- Wie die Profilbilder (0091): gespeichert wird nie das Original, sondern
-- ein serverseitig neu kodiertes WebP (common/bild.ts, zimmerFotoAufbereiten).
-- Das Neukodieren entfernt GPS-Position, Geraet und Aufnahmezeit. Hoechstens
-- acht je Zimmer (Konzept, offene Frage 3), per Trigger, nicht per Code.
CREATE TABLE zimmer_foto (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id   uuid NOT NULL REFERENCES mandant(id),
  zimmer_id    uuid NOT NULL,
  inhalt       bytea NOT NULL,
  inhalt_hash  text NOT NULL,
  beschriftung text CHECK (length(beschriftung) <= 60),
  reihenfolge  integer NOT NULL DEFAULT 0,
  erstellt_von uuid REFERENCES benutzer(id),
  erstellt_am  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (zimmer_id, mandant_id) REFERENCES zimmer (id, mandant_id)
);
CREATE INDEX zimmer_foto_zimmer ON zimmer_foto (zimmer_id);

ALTER TABLE zimmer_foto ENABLE ROW LEVEL SECURITY;
ALTER TABLE zimmer_foto FORCE ROW LEVEL SECURITY;
CREATE POLICY zimmer_foto_isolation ON zimmer_foto
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

REVOKE UPDATE ON zimmer_foto FROM zimmerakte_app;
GRANT UPDATE (beschriftung, reihenfolge) ON zimmer_foto TO zimmerakte_app;

CREATE FUNCTION zimmer_foto_hoechstens_acht() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Zeile des Zimmers sperren: zwei gleichzeitige Uploads sollen nicht
  -- beide "noch sieben" lesen und zusammen neun ergeben.
  PERFORM 1 FROM zimmer WHERE id = NEW.zimmer_id FOR UPDATE;
  IF (SELECT count(*) FROM zimmer_foto WHERE zimmer_id = NEW.zimmer_id) >= 8 THEN
    RAISE EXCEPTION 'zimmer_foto: hoechstens acht Fotos je Zimmer' USING ERRCODE = 'ZA008';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER zimmer_foto_hoechstens_acht
  BEFORE INSERT ON zimmer_foto
  FOR EACH ROW EXECUTE FUNCTION zimmer_foto_hoechstens_acht();
