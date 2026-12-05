-- Kassenbuch: Zahlungsweg, Quittung, Sammelbuchung, Spartopf, Startwert und
-- Import (Konzept kassenbuch-quittung/konzept-kassenbuch-quittung.md, Teile 1-4,
-- freigegeben von Dennis am 05.12.2026: "okay setzte bitte einmal alles um").
--
-- Grundsatz bleibt Regel 5: eine Kassenbuchung ist unveraenderlich. Alle neuen
-- Spalten an kassenbuchung stehen deshalb NICHT in der GRANT-UPDATE-Liste aus
-- 0011 -- Zahlungsweg, Topf und Herkunft sind so fest wie der Betrag. Ein
-- Fehler wird storniert und neu gebucht.
--
--  1. Zahlungsweg (bar | ueberweisung | umbuchung) und Vermerk an der Buchung,
--     Vorgabe "HZL-Auszahlung" in den Stammdaten der Akte.
--  2. Sammelbuchung: Klammer kassenbuchung_sammel + Teile als normale
--     Buchungszeilen. Jeder Teil behaelt seinen Typ, damit DATEV-Gegenkonto,
--     HZL-Wochensperre und Auswertung nach Art unveraendert an der Zeile
--     haengen. Alle Teile teilen die Belegnummer der Klammer (KB-00090-1..n).
--  3. Spartopf: Topf verfuegbar | angespart je Zeile. Ansparen ist eine
--     Umbuchung (zwei Zeilen, Summe 0, kein Geld bewegt), Auszahlen fuer eine
--     Anschaffung eine Ausgabe aus dem Topf angespart -- auf Wunsch erst nach
--     Freigabe einer Leitung (spartopf_antrag, Vier-Augen).
--  4. Startwert (Herkunft 'startwert') und Import (Herkunft 'import') fuer die
--     Uebernahme aus dem Vorsystem, Statistik-Vortrag nur fuer "nach Art".
--  5. DATEV: Bankkonto fuer Ueberweisungen, "DATEV ab" fuer Altbestand.

-- ---------------------------------------------------------------------------
-- 1. Zahlungsweg
-- ---------------------------------------------------------------------------
-- Bestand: alle bisherigen Buchungen waren bar, der DEFAULT stimmt also.
-- 'umbuchung' gibt es nur fuer die beiden Zeilen beim Ansparen: dort bewegt
-- sich weder Bargeld noch Bankgeld, nur der Topf wechselt.
ALTER TABLE kassenbuchung
  ADD COLUMN zahlungsweg text NOT NULL DEFAULT 'bar'
    CHECK (zahlungsweg IN ('bar', 'ueberweisung', 'umbuchung')),
  ADD COLUMN zahlungsvermerk text CHECK (char_length(zahlungsvermerk) <= 200);

-- NULL heisst "bar" -- die Stammdaten werden je Abschnitt mit COALESCE
-- gespeichert (klient-stammdaten.service.ts), ein NOT NULL wuerde dort beim
-- ersten Speichern eines anderen Abschnitts scheitern.
ALTER TABLE klient_stammdaten
  ADD COLUMN hzl_auszahlungsart text CHECK (hzl_auszahlungsart IN ('bar', 'ueberweisung'));

-- ---------------------------------------------------------------------------
-- 2. Topf und Herkunft
-- ---------------------------------------------------------------------------
ALTER TABLE kassenbuchung
  ADD COLUMN topf text NOT NULL DEFAULT 'verfuegbar' CHECK (topf IN ('verfuegbar', 'angespart')),
  ADD COLUMN herkunft text NOT NULL DEFAULT 'erfasst' CHECK (herkunft IN ('erfasst', 'startwert', 'import')),
  ADD COLUMN import_id uuid,
  ADD COLUMN import_zeile integer;

-- Angespart wird nur fuer eine Person, nie fuer eine Hauskasse.
ALTER TABLE kassenbuchung ADD CONSTRAINT kassenbuchung_topf_nur_klient
  CHECK (topf = 'verfuegbar' OR klient_id IS NOT NULL);

-- Ein Startwert ist die Uebernahme eines Bestands, keine Geldbewegung -- er
-- hat keinen Buchungstyp. Jede andere Zeile braucht weiter einen.
ALTER TABLE kassenbuchung ALTER COLUMN typ_id DROP NOT NULL;
ALTER TABLE kassenbuchung ADD CONSTRAINT kassenbuchung_typ_ausser_startwert
  CHECK ((typ_id IS NULL) = (herkunft = 'startwert'));
ALTER TABLE kassenbuchung ADD CONSTRAINT kassenbuchung_import_vollstaendig
  CHECK ((herkunft = 'import') = (import_id IS NOT NULL));

-- Hoechstens ein gueltiger Startwert je Person und Topf bzw. je Hauskasse.
CREATE UNIQUE INDEX kassenbuchung_startwert_klient_einmal
  ON kassenbuchung (klient_id, topf) WHERE herkunft = 'startwert' AND NOT storniert AND klient_id IS NOT NULL;
CREATE UNIQUE INDEX kassenbuchung_startwert_standort_einmal
  ON kassenbuchung (standort_id) WHERE herkunft = 'startwert' AND NOT storniert AND standort_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. Import
-- ---------------------------------------------------------------------------
-- Die Datei selbst wird nicht gespeichert (Sozialdaten laegen sonst doppelt),
-- nur Dateiname, Zuordnung der Spalten (fuer den naechsten Import gemerkt)
-- und Ergebnis.
CREATE TABLE kassenbuch_import (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id    uuid NOT NULL REFERENCES mandant(id),
  dateiname     text NOT NULL CHECK (char_length(dateiname) BETWEEN 1 AND 200),
  zeilen        integer NOT NULL CHECK (zeilen >= 0),
  importiert    integer NOT NULL CHECK (importiert >= 0),
  zuordnung     jsonb NOT NULL,
  von           uuid NOT NULL,
  am            timestamptz NOT NULL DEFAULT now(),
  storniert_am  timestamptz,
  storniert_von uuid,
  UNIQUE (id, mandant_id),
  FOREIGN KEY (von, mandant_id) REFERENCES benutzer (id, mandant_id),
  FOREIGN KEY (storniert_von, mandant_id) REFERENCES benutzer (id, mandant_id),
  CHECK ((storniert_am IS NULL) = (storniert_von IS NULL))
);
ALTER TABLE kassenbuch_import ENABLE ROW LEVEL SECURITY;
ALTER TABLE kassenbuch_import FORCE ROW LEVEL SECURITY;
CREATE POLICY kassenbuch_import_isolation ON kassenbuch_import
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE, DELETE ON kassenbuch_import FROM zimmerakte_app;
GRANT UPDATE (storniert_am, storniert_von) ON kassenbuch_import TO zimmerakte_app;

ALTER TABLE kassenbuchung ADD CONSTRAINT kassenbuchung_import_fk
  FOREIGN KEY (import_id, mandant_id) REFERENCES kassenbuch_import (id, mandant_id);
CREATE INDEX kassenbuchung_import_idx ON kassenbuchung (import_id) WHERE import_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 4. Sammelbuchung
-- ---------------------------------------------------------------------------
-- Person, Datum, Zahlungsweg und Richtung stehen einmal an der Klammer; der
-- Trigger unten vergleicht jede Teilzeile damit. So kann auch ein Fehler im
-- Code keine Sammelbuchung mit zwei Daten oder zwei Personen erzeugen.
CREATE TABLE kassenbuchung_sammel (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id   uuid NOT NULL REFERENCES mandant(id),
  klient_id    uuid,
  standort_id  uuid,
  datum        date NOT NULL,
  zahlungsweg  text NOT NULL CHECK (zahlungsweg IN ('bar', 'ueberweisung')),
  richtung     text NOT NULL CHECK (richtung IN ('ausgabe', 'einnahme')),
  gebucht_von  uuid NOT NULL,
  erstellt_am  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, mandant_id),
  CHECK ((klient_id IS NULL) <> (standort_id IS NULL)),
  FOREIGN KEY (klient_id, mandant_id) REFERENCES klient (id, mandant_id),
  FOREIGN KEY (standort_id, mandant_id) REFERENCES standort (id, mandant_id),
  FOREIGN KEY (gebucht_von, mandant_id) REFERENCES benutzer (id, mandant_id)
);
ALTER TABLE kassenbuchung_sammel ENABLE ROW LEVEL SECURITY;
ALTER TABLE kassenbuchung_sammel FORCE ROW LEVEL SECURITY;
CREATE POLICY kassenbuchung_sammel_isolation ON kassenbuchung_sammel
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE, DELETE ON kassenbuchung_sammel FROM zimmerakte_app;

-- sammel_pos: Nummer des Teils (1..n). Die beiden Zeilen einer Umbuchung
-- (Spargeld: -verfuegbar / +angespart) teilen sich eine Position, sie sind
-- fuer den Menschen EIN Teil.
ALTER TABLE kassenbuchung
  ADD COLUMN sammel_id uuid,
  ADD COLUMN sammel_pos smallint CHECK (sammel_pos BETWEEN 1 AND 10),
  ADD CONSTRAINT kassenbuchung_sammel_fk FOREIGN KEY (sammel_id, mandant_id) REFERENCES kassenbuchung_sammel (id, mandant_id),
  ADD CONSTRAINT kassenbuchung_sammel_vollstaendig CHECK ((sammel_id IS NULL) = (sammel_pos IS NULL));
CREATE UNIQUE INDEX kassenbuchung_sammel_teil_eindeutig ON kassenbuchung (sammel_id, sammel_pos, topf) WHERE sammel_id IS NOT NULL;

-- Kopf = Teil 1 im Topf verfuegbar. An ihm haengen Unterschrift,
-- Idempotenzschluessel und Storno-Antrag der ganzen Sammelbuchung.
CREATE FUNCTION kassenbuchung_sammel_pruefen() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  s kassenbuchung_sammel%ROWTYPE;
BEGIN
  IF NEW.sammel_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO s FROM kassenbuchung_sammel WHERE id = NEW.sammel_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sammelbuchung % nicht gefunden', NEW.sammel_id;
  END IF;
  IF NEW.klient_id IS DISTINCT FROM s.klient_id OR NEW.standort_id IS DISTINCT FROM s.standort_id
     OR NEW.datum <> s.datum OR NEW.gebucht_von IS DISTINCT FROM s.gebucht_von THEN
    RAISE EXCEPTION 'Teil passt nicht zur Sammelbuchung (Person, Datum oder buchende Person)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.zahlungsweg <> 'umbuchung' THEN
    IF NEW.zahlungsweg <> s.zahlungsweg THEN
      RAISE EXCEPTION 'Teil hat einen anderen Zahlungsweg als die Sammelbuchung' USING ERRCODE = 'check_violation';
    END IF;
    IF (s.richtung = 'ausgabe') <> (NEW.betrag_cent < 0) THEN
      RAISE EXCEPTION 'Teil hat eine andere Richtung als die Sammelbuchung' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER kassenbuchung_sammel_teil
  BEFORE INSERT ON kassenbuchung
  FOR EACH ROW EXECUTE FUNCTION kassenbuchung_sammel_pruefen();

-- Belegnummer: alle Teile teilen die Nummer des Kopfs (DATEV: Belegfeld 1 ist
-- fuer alle Zeilen einer Splitbuchung gleich). Der Nummernkreis bleibt
-- lueckenlos, weil nur der Kopf eine neue Nummer zieht. Der eindeutige Index
-- aus 0059 gilt deshalb nur noch fuer Koepfe und Einzelbuchungen.
DROP INDEX kassenbuchung_belegnummer_eindeutig;
CREATE UNIQUE INDEX kassenbuchung_belegnummer_eindeutig ON kassenbuchung (mandant_id, belegnummer)
  WHERE sammel_id IS NULL OR (sammel_pos = 1 AND topf = 'verfuegbar');

CREATE OR REPLACE FUNCTION kassenbuchung_belegnummer_vergeben() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  nr integer;
BEGIN
  IF NEW.sammel_id IS NOT NULL AND NOT (NEW.sammel_pos = 1 AND NEW.topf = 'verfuegbar') THEN
    SELECT belegnummer INTO nr FROM kassenbuchung
     WHERE sammel_id = NEW.sammel_id AND sammel_pos = 1 AND topf = 'verfuegbar';
    IF nr IS NULL THEN
      RAISE EXCEPTION 'Sammelbuchung %: Kopf (Teil 1) muss zuerst eingefuegt werden', NEW.sammel_id;
    END IF;
    NEW.belegnummer := nr;
    RETURN NEW;
  END IF;
  INSERT INTO kassenbuch_nummernkreis (mandant_id, letzte) VALUES (NEW.mandant_id, 1)
  ON CONFLICT (mandant_id) DO UPDATE SET letzte = kassenbuch_nummernkreis.letzte + 1
  RETURNING letzte INTO nr;
  NEW.belegnummer := nr;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Spartopf
-- ---------------------------------------------------------------------------
-- spartopf am Typ: 'ansparen' (Spargeld, wird zur Umbuchung) oder
-- 'auszahlen' (Anschaffung aus Erspartem, Ausgabe aus dem Topf angespart).
-- Je Traeger hoechstens ein Typ je Rolle, sonst waere unklar, welcher gemeint ist.
ALTER TABLE kassenbuchung_typ
  ADD COLUMN spartopf text CHECK (spartopf IN ('ansparen', 'auszahlen'));
CREATE UNIQUE INDEX kassenbuchung_typ_spartopf_einmal ON kassenbuchung_typ (mandant_id, spartopf) WHERE spartopf IS NOT NULL;

INSERT INTO kassenbuchung_typ (mandant_id, bezeichnung, kommentar_pflicht, ist_hzl)
  SELECT id, 'Stromgeld', false, false FROM mandant
  ON CONFLICT (mandant_id, bezeichnung) DO NOTHING;
-- Hat ein Traeger schon einen Typ "Spargeld" angelegt, bekommt genau der die
-- Rolle; sonst wird er neu angelegt.
INSERT INTO kassenbuchung_typ (mandant_id, bezeichnung, kommentar_pflicht, ist_hzl)
  SELECT id, 'Spargeld', false, false FROM mandant
  ON CONFLICT (mandant_id, bezeichnung) DO NOTHING;
UPDATE kassenbuchung_typ SET spartopf = 'ansparen' WHERE bezeichnung = 'Spargeld';
INSERT INTO kassenbuchung_typ (mandant_id, bezeichnung, kommentar_pflicht, ist_hzl, spartopf)
  SELECT id, 'Anschaffung aus Erspartem', true, false, 'auszahlen' FROM mandant
  ON CONFLICT (mandant_id, bezeichnung) DO UPDATE SET spartopf = 'auszahlen';

CREATE OR REPLACE FUNCTION kassenbuchung_typ_standard_anlegen() RETURNS trigger AS $$
BEGIN
  INSERT INTO kassenbuchung_typ (mandant_id, bezeichnung, kommentar_pflicht, ist_hzl, spartopf) VALUES
    (NEW.id, 'HZL', false, true, NULL),
    (NEW.id, 'Einzahlung', true, false, NULL),
    (NEW.id, 'Sonstiges', true, false, NULL),
    (NEW.id, 'Stromgeld', false, false, NULL),
    (NEW.id, 'Spargeld', false, false, 'ansparen'),
    (NEW.id, 'Anschaffung aus Erspartem', true, false, 'auszahlen');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Der Topf angespart darf nie unter null fallen -- weder durch eine
-- Auszahlung noch durch den Storno einer Ansparung, deren Geld schon
-- ausgegeben ist. AFTER-Trigger feuern am Ende der Anweisung und sehen deren
-- vollstaendiges Ergebnis (Storno einer ganzen Sammelbuchung in EINEM UPDATE).
-- Die Sperre je Person serialisiert zwei gleichzeitige Auszahlungen, die
-- einzeln beide noch passen wuerden.
CREATE FUNCTION kassenbuchung_spartopf_pruefen() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  stand bigint;
BEGIN
  IF NEW.klient_id IS NULL OR NEW.topf <> 'angespart' THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('spartopf:' || NEW.klient_id::text));
  SELECT COALESCE(SUM(betrag_cent), 0) INTO stand FROM kassenbuchung
   WHERE klient_id = NEW.klient_id AND topf = 'angespart' AND NOT storniert;
  IF stand < 0 THEN
    RAISE EXCEPTION 'Der Spartopf reicht nicht (Stand danach % Cent)', stand USING ERRCODE = 'ZA003';
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER kassenbuchung_spartopf
  AFTER INSERT OR UPDATE OF storniert ON kassenbuchung
  FOR EACH ROW EXECUTE FUNCTION kassenbuchung_spartopf_pruefen();

-- Einstellungen des Kassenbuchs je Traeger. Startet mit Freigabe AN
-- (Konzept Teil 4): eine Auszahlung aus dem Ersparten braucht die Freigabe
-- einer Leitung.
CREATE TABLE kassenbuch_einstellung (
  mandant_id          uuid PRIMARY KEY REFERENCES mandant(id) ON DELETE CASCADE,
  spartopf_freigabe   boolean NOT NULL DEFAULT true,
  -- Gemeinsamer Stichtag fuer die Uebernahme aus dem Vorsystem (nur Vorschlag
  -- im Dialog, jeder Startwert hat sein eigenes Datum).
  uebernahme_stichtag date,
  geaendert_von       uuid REFERENCES benutzer(id),
  geaendert_am        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE kassenbuch_einstellung ENABLE ROW LEVEL SECURITY;
ALTER TABLE kassenbuch_einstellung FORCE ROW LEVEL SECURITY;
CREATE POLICY kassenbuch_einstellung_isolation ON kassenbuch_einstellung
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE, DELETE ON kassenbuch_einstellung FROM zimmerakte_app;
GRANT UPDATE (spartopf_freigabe, uebernahme_stichtag, geaendert_von, geaendert_am) ON kassenbuch_einstellung TO zimmerakte_app;

-- Antrag auf Auszahlung aus dem Spartopf. Vier-Augen als CHECK auf derselben
-- Zeile: wer beantragt, entscheidet nicht -- auch keine Leitung ueber den
-- eigenen Antrag. Ausgezahlt wird danach als normale Buchung
-- (kassenbuchung_id), damit Unterschrift und Quittung wie immer laufen.
CREATE TABLE spartopf_antrag (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id       uuid NOT NULL REFERENCES mandant(id),
  klient_id        uuid NOT NULL,
  betrag_cent      integer NOT NULL CHECK (betrag_cent > 0),
  anschaffung      text NOT NULL CHECK (char_length(anschaffung) BETWEEN 1 AND 200),
  zahlungsweg      text NOT NULL CHECK (zahlungsweg IN ('bar', 'ueberweisung')),
  status           text NOT NULL DEFAULT 'beantragt' CHECK (status IN ('beantragt', 'freigegeben', 'abgelehnt', 'ausgezahlt')),
  beantragt_von    uuid NOT NULL,
  beantragt_am     timestamptz NOT NULL DEFAULT now(),
  entschieden_von  uuid,
  entschieden_am   timestamptz,
  ablehnung_grund  text,
  kassenbuchung_id uuid,
  UNIQUE (id, mandant_id),
  FOREIGN KEY (klient_id, mandant_id) REFERENCES klient (id, mandant_id),
  FOREIGN KEY (beantragt_von, mandant_id) REFERENCES benutzer (id, mandant_id),
  FOREIGN KEY (entschieden_von, mandant_id) REFERENCES benutzer (id, mandant_id),
  FOREIGN KEY (kassenbuchung_id, mandant_id) REFERENCES kassenbuchung (id, mandant_id),
  CHECK (entschieden_von IS NULL OR entschieden_von <> beantragt_von),
  CHECK ((status = 'beantragt') = (entschieden_von IS NULL)),
  CHECK ((status = 'beantragt') = (entschieden_am IS NULL)),
  CHECK (status <> 'abgelehnt' OR ablehnung_grund IS NOT NULL),
  CHECK ((status = 'ausgezahlt') = (kassenbuchung_id IS NOT NULL))
);
CREATE INDEX spartopf_antrag_klient_idx ON spartopf_antrag (klient_id, beantragt_am DESC);
ALTER TABLE spartopf_antrag ENABLE ROW LEVEL SECURITY;
ALTER TABLE spartopf_antrag FORCE ROW LEVEL SECURITY;
CREATE POLICY spartopf_antrag_isolation ON spartopf_antrag
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE, DELETE ON spartopf_antrag FROM zimmerakte_app;
GRANT UPDATE (status, entschieden_von, entschieden_am, ablehnung_grund, kassenbuchung_id) ON spartopf_antrag TO zimmerakte_app;

-- ---------------------------------------------------------------------------
-- 6. Auszahlungsplan und Statistik-Vortrag
-- ---------------------------------------------------------------------------
-- Der Plan ist eine Vorlage, keine Buchung -- frei aenderbar (der Service
-- ersetzt ihn als Ganzes).
CREATE TABLE klient_auszahlungsplan (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id  uuid NOT NULL REFERENCES mandant(id),
  klient_id   uuid NOT NULL,
  typ_id      uuid NOT NULL,
  zweck       text CHECK (char_length(zweck) <= 200),
  betrag_cent integer NOT NULL CHECK (betrag_cent > 0),
  position    smallint NOT NULL CHECK (position BETWEEN 1 AND 10),
  UNIQUE (klient_id, position),
  FOREIGN KEY (klient_id, mandant_id) REFERENCES klient (id, mandant_id) ON DELETE CASCADE,
  FOREIGN KEY (typ_id, mandant_id) REFERENCES kassenbuchung_typ (id, mandant_id)
);
ALTER TABLE klient_auszahlungsplan ENABLE ROW LEVEL SECURITY;
ALTER TABLE klient_auszahlungsplan FORCE ROW LEVEL SECURITY;
CREATE POLICY klient_auszahlungsplan_isolation ON klient_auszahlungsplan
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

-- "Bisher ausgezahlt" je Art vor dem Stichtag -- nur fuer die Statistik
-- "seit Aufnahme", aendert keinen Stand. Haengt am Startwert und geht mit ihm.
CREATE TABLE kassenbuch_statistik_vortrag (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id   uuid NOT NULL REFERENCES mandant(id),
  startwert_id uuid NOT NULL,
  typ_id       uuid NOT NULL,
  seit         date NOT NULL,
  betrag_cent  integer NOT NULL CHECK (betrag_cent > 0),
  UNIQUE (startwert_id, typ_id),
  FOREIGN KEY (startwert_id, mandant_id) REFERENCES kassenbuchung (id, mandant_id),
  FOREIGN KEY (typ_id, mandant_id) REFERENCES kassenbuchung_typ (id, mandant_id)
);
ALTER TABLE kassenbuch_statistik_vortrag ENABLE ROW LEVEL SECURITY;
ALTER TABLE kassenbuch_statistik_vortrag FORCE ROW LEVEL SECURITY;
CREATE POLICY kassenbuch_statistik_vortrag_isolation ON kassenbuch_statistik_vortrag
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE, DELETE ON kassenbuch_statistik_vortrag FROM zimmerakte_app;

-- ---------------------------------------------------------------------------
-- 7. DATEV
-- ---------------------------------------------------------------------------
-- Bankkonto: Gegenstueck zum Kassenkonto fuer Ueberweisungen (eine
-- Ueberweisung ist keine Kassenbewegung). datev_ab: Buchungen davor (Import
-- aus dem Vorsystem) hat die Kanzlei schon -- sie gehen nie an DATEV.
ALTER TABLE datev_einstellung
  ADD COLUMN bankkonto integer CHECK (bankkonto BETWEEN 1 AND 999999999),
  ADD COLUMN datev_ab date;
GRANT UPDATE (bankkonto, datev_ab) ON datev_einstellung TO zimmerakte_app;

-- ---------------------------------------------------------------------------
-- 8. Rechte
-- ---------------------------------------------------------------------------
-- Startwert und Import nur fuer Leitungen: wer heute ueber Stornos
-- entscheidet, bekommt beide neuen Rechte. Andere nur ueber die Rechtematrix.
INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt)
SELECT r.mandant_id, r.account_typ_id, 'kassenbuch', neu.aktion, r.scope, r.erlaubt
FROM account_typ_recht r
CROSS JOIN (VALUES ('startwert'), ('spartopf-freigeben')) AS neu(aktion)
WHERE r.modul = 'kassenbuch' AND r.aktion = 'storno-entscheiden'
ON CONFLICT (account_typ_id, modul, aktion) DO NOTHING;
