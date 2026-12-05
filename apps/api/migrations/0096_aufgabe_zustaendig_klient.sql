-- Aufgaben Stufe 1 (Konzept "Automatische Aufgaben nach Regeln", 05.12.2026):
-- mehrere Zuständige je Aufgabe und eine Klient:in als Bezug.
--
-- Mehrere Zuständige: Eine gemeinsame Aufgabe (z. B. "Daueraufträge
-- stoppen" für Bezugsbetreuung UND Einrichtungsleitung) ist EINE Aufgabe.
-- Wer abhakt, erledigt sie für alle, und alle sehen, wer es war. Deshalb
-- eine Zeile je Person in aufgabe_zustaendig statt einer Kopie der Aufgabe
-- je Person. zugewiesen_an verschwindet: dieselbe Wahrheit an zwei Orten
-- liefe auseinander (CLAUDE.md, Regel 4). Die bisherigen Zuweisungen
-- wandern unverändert mit.
--
-- Klient:in als Bezug: Aufgaben, die eine Person betreffen ("Auszug
-- vorbereiten"), gehören in ihre Akte und sind für alle sichtbar, die die
-- Akte sehen dürfen -- nicht nur für die anlegende Person. Der Name steht
-- dabei NIE im Aufgabentext, er kommt beim Lesen aus der Akte (Regel 6):
-- so greifen Initialen und Anonymisierung. 0060 hatte schon einmal eine
-- Spalte klient_id (für die Schichtübergabe, 0064 entfernt); diese hier ist
-- ein echter Bezug mit zusammengesetztem Fremdschlüssel und gehört zur
-- Regel "höchstens ein Bezug" aus 0089.

-- ---------------------------------------------------------------------------
-- Zuständige
-- ---------------------------------------------------------------------------
CREATE TABLE aufgabe_zustaendig (
  mandant_id     uuid NOT NULL REFERENCES mandant(id),
  aufgabe_id     uuid NOT NULL,
  benutzer_id    uuid NOT NULL,
  zugewiesen_am  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (aufgabe_id, benutzer_id),
  FOREIGN KEY (aufgabe_id, mandant_id) REFERENCES aufgabe (id, mandant_id) ON DELETE CASCADE,
  FOREIGN KEY (benutzer_id, mandant_id) REFERENCES benutzer (id, mandant_id)
);

-- Für den Zähler am Menüpunkt: "was liegt bei mir".
CREATE INDEX aufgabe_zustaendig_benutzer_idx ON aufgabe_zustaendig (mandant_id, benutzer_id);

ALTER TABLE aufgabe_zustaendig ENABLE ROW LEVEL SECURITY;
ALTER TABLE aufgabe_zustaendig FORCE ROW LEVEL SECURITY;
-- Nur der Mandant: wer welche Aufgabe-ID hat, verrät nichts ohne die
-- Aufgabe selbst, und die schützt ihre eigene Policy unten. Eine Policy,
-- die hier wieder auf aufgabe schaut, wäre eine Rekursion zwischen beiden.
CREATE POLICY aufgabe_zustaendig_isolation ON aufgabe_zustaendig
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

-- Zuständig ist man oder nicht: hinzufügen oder entfernen, nie umschreiben.
REVOKE UPDATE ON aufgabe_zustaendig FROM zimmerakte_app;

INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id, zugewiesen_am)
SELECT a.mandant_id, a.id, a.zugewiesen_an, a.geaendert_am
FROM aufgabe a
WHERE a.zugewiesen_an IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Klient:in als Bezug
-- ---------------------------------------------------------------------------
ALTER TABLE aufgabe ADD COLUMN klient_id uuid;
ALTER TABLE aufgabe ADD CONSTRAINT aufgabe_klient_fk
  FOREIGN KEY (klient_id, mandant_id) REFERENCES klient (id, mandant_id);
CREATE INDEX aufgabe_klient_offen_idx ON aufgabe (mandant_id, klient_id) WHERE erledigt_am IS NULL AND klient_id IS NOT NULL;

ALTER TABLE aufgabe DROP CONSTRAINT aufgabe_ein_bezug;
ALTER TABLE aufgabe ADD CONSTRAINT aufgabe_ein_bezug
  CHECK (num_nonnulls(standort_id, raum_id, zimmer_id, klient_id) <= 1);

-- Bezug bleibt fest (Begründung in 0089), jetzt auch die Klient:in.
CREATE OR REPLACE FUNCTION aufgabe_ort_bezug_fest() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.standort_id IS DISTINCT FROM OLD.standort_id
     OR NEW.raum_id IS DISTINCT FROM OLD.raum_id
     OR NEW.zimmer_id IS DISTINCT FROM OLD.zimmer_id
     OR NEW.klient_id IS DISTINCT FROM OLD.klient_id THEN
    RAISE EXCEPTION 'Der Bezug einer Aufgabe (Einrichtung, Raum, Zimmer, Klient:in) kann nicht geändert werden.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER aufgabe_ort_bezug_fest ON aufgabe;
CREATE TRIGGER aufgabe_ort_bezug_fest
  BEFORE UPDATE OF standort_id, raum_id, zimmer_id, klient_id ON aufgabe
  FOR EACH ROW EXECUTE FUNCTION aufgabe_ort_bezug_fest();

-- Wird die Akte anonymisiert, gehen ihre Aufgaben mit: Titel und
-- Beschreibung sind Freitext und können Gesundheitsdaten tragen (Art. 9
-- DSGVO). Eigener Trigger statt einer weiteren Zeile in
-- klient_daten_bei_anonymisierung(): die Funktion ist schon zweimal
-- ersetzt worden, ein dritter vollständiger Nachbau wäre die Stelle, an
-- der eine Zeile verloren geht.
CREATE FUNCTION aufgabe_bei_klient_anonymisierung() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.anonymisiert_am IS NOT NULL AND OLD.anonymisiert_am IS NULL THEN
    DELETE FROM aufgabe WHERE klient_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER aufgabe_bei_klient_anonymisierung
  AFTER UPDATE OF anonymisiert_am ON klient
  FOR EACH ROW EXECUTE FUNCTION aufgabe_bei_klient_anonymisierung();

-- ---------------------------------------------------------------------------
-- Sichtbarkeit (Ebene 1 Mandant, Ebene 3 Person; Ebene 2 Standort bleibt im
-- Service, siehe 0033)
-- ---------------------------------------------------------------------------
-- Persönlich ist eine Aufgabe ohne jeden Bezug. Sie sieht, wer sie angelegt
-- hat oder für sie zuständig ist -- auch keine Leitung sonst.
DROP POLICY aufgabe_isolation ON aufgabe;
CREATE POLICY aufgabe_isolation ON aufgabe
  USING (
    mandant_id = current_setting('app.mandant_id', true)::uuid
    AND (
      zimmer_id IS NOT NULL
      OR standort_id IS NOT NULL
      OR raum_id IS NOT NULL
      OR klient_id IS NOT NULL
      OR erstellt_von = current_setting('app.benutzer_id', true)::uuid
      OR EXISTS (
        SELECT 1 FROM aufgabe_zustaendig az
        WHERE az.aufgabe_id = aufgabe.id
          AND az.benutzer_id = current_setting('app.benutzer_id', true)::uuid
      )
    )
  );

ALTER TABLE aufgabe DROP COLUMN zugewiesen_an;

-- ---------------------------------------------------------------------------
-- Die zwei festen Erinnerungen (0071, 0081) schreiben die Zuständigkeit
-- jetzt in aufgabe_zustaendig. Sonst unverändert; mit den Aufgabenregeln
-- (Stufe 2) werden sie zu Regeln.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION kostenuebernahme_erinnerungen_erzeugen()
RETURNS TABLE (mandant_id uuid, aufgaben bigint)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  s integer;
  v_stufe integer;
  v_zimmer uuid;
  v_betreuer uuid;
  v_ersteller uuid;
  v_aufgabe uuid;
  v_eingefuegt uuid;
  v_zaehler bigint;
  m uuid;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('kostenuebernahme_erinnerungen_erzeugen', 0)) THEN
    RETURN;
  END IF;

  FOR m IN SELECT id FROM mandant ORDER BY id LOOP
    v_zaehler := 0;

    FOR r IN
      SELECT ko.id, ko.klient_id, ko.amt, ko.bis, ko.erstellt_von, (ko.bis - CURRENT_DATE) AS tage
      FROM kostenuebernahme ko
      JOIN klient k ON k.id = ko.klient_id
      WHERE ko.mandant_id = m
        AND ko.bis IS NOT NULL
        AND ko.bis BETWEEN CURRENT_DATE AND CURRENT_DATE + 90
        AND k.anonymisiert_am IS NULL
        AND k.archiviert_am IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM kostenuebernahme folge
          WHERE folge.klient_id = ko.klient_id
            AND folge.id <> ko.id
            AND folge.von <= ko.bis
            AND (folge.bis IS NULL OR folge.bis > ko.bis)
        )
      ORDER BY ko.bis
    LOOP
      -- Die Aufgabe haengt am Zimmer; ohne aktuelle Belegung gibt es keins.
      -- Dann gar nichts vermerken, damit die Erinnerung nachgeholt wird,
      -- sobald jemand einzieht. Das Dashboard zeigt den Zeitraum trotzdem.
      SELECT bel.zimmer_id INTO v_zimmer
      FROM belegung bel
      WHERE bel.klient_id = r.klient_id AND bel.auszug IS NULL AND bel.einzug <= CURRENT_DATE
      ORDER BY bel.einzug DESC
      LIMIT 1;
      CONTINUE WHEN v_zimmer IS NULL;

      SELECT b.id INTO v_betreuer
      FROM klient_stammdaten st
      JOIN benutzer b ON b.id = st.bezugsbetreuer_id AND b.aktiv
      WHERE st.klient_id = r.klient_id;

      -- Pflichtfeld erstellt_von: Bezugsbetreuung, sonst wer den Zeitraum
      -- erfasst hat, sonst die dienstaelteste aktive Person des Mandanten (benutzer.rolle gibt
      -- es seit dem Organigramm nicht mehr; der Wert dient nur der Herkunft, die
      -- Sichtbarkeit laeuft ueber das Zimmer).
      v_ersteller := COALESCE(
        v_betreuer,
        (SELECT b.id FROM benutzer b WHERE b.id = r.erstellt_von AND b.aktiv),
        (SELECT b.id FROM benutzer b
          WHERE b.mandant_id = m AND b.aktiv
          ORDER BY b.erstellt_am LIMIT 1)
      );
      CONTINUE WHEN v_ersteller IS NULL;

      -- Dringendste zutreffende Stufe: die kleinste Schwelle, die noch >= Restzeit ist.
      v_stufe := CASE WHEN r.tage <= 30 THEN 30 WHEN r.tage <= 60 THEN 60 ELSE 90 END;

      FOREACH s IN ARRAY ARRAY[90, 60, 30] LOOP
        CONTINUE WHEN s < r.tage;

        INSERT INTO kostenuebernahme_erinnerung (mandant_id, kostenuebernahme_id, stufe_tage)
        VALUES (m, r.id, s)
        ON CONFLICT (kostenuebernahme_id, stufe_tage) DO NOTHING
        RETURNING id INTO v_eingefuegt;

        IF v_eingefuegt IS NOT NULL AND s = v_stufe THEN
          INSERT INTO aufgabe (mandant_id, titel, beschreibung, prioritaet, faellig_am, zimmer_id, erstellt_von)
          VALUES (
            m,
            format('Kostenübernahme endet in %s Tagen', r.tage),
            format(
              'Die Kostenübernahme (%s) läuft am %s aus. Bitte rechtzeitig die Verlängerung beim Amt klären.',
              r.amt, to_char(r.bis, 'DD.MM.YYYY')
            ),
            CASE s WHEN 30 THEN 'hoch' ELSE 'normal' END::aufgabe_prioritaet,
            GREATEST(CURRENT_DATE, r.bis - CASE s WHEN 90 THEN 60 WHEN 60 THEN 30 ELSE 14 END),
            v_zimmer,
            v_ersteller
          )
          RETURNING id INTO v_aufgabe;

          IF v_betreuer IS NOT NULL THEN
            INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id) VALUES (m, v_aufgabe, v_betreuer);
          END IF;
          UPDATE kostenuebernahme_erinnerung SET aufgabe_id = v_aufgabe WHERE id = v_eingefuegt;
          v_zaehler := v_zaehler + 1;
        END IF;
        v_eingefuegt := NULL;
      END LOOP;
    END LOOP;

    IF v_zaehler > 0 THEN
      mandant_id := m;
      aufgaben := v_zaehler;
      RETURN NEXT;
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION standort_vereinbarung_erinnerungen_erzeugen()
RETURNS TABLE (mandant_id uuid, aufgaben bigint)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  s integer;
  v_stufe integer;
  v_empfaenger uuid;
  v_aufgabe uuid;
  v_eingefuegt uuid;
  v_zaehler bigint;
  m uuid;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('standort_vereinbarung_erinnerungen_erzeugen', 0)) THEN
    RETURN;
  END IF;

  FOR m IN SELECT id FROM mandant ORDER BY id LOOP
    v_zaehler := 0;

    FOR r IN
      SELECT v.id, v.standort_id, v.art, v.partner, v.gueltig_bis, v.erstellt_von,
             st.name AS standort_name, (v.gueltig_bis - CURRENT_DATE) AS tage
      FROM standort_vereinbarung v
      JOIN standort st ON st.id = v.standort_id
      WHERE v.mandant_id = m
        AND st.aktiv
        AND v.storniert_am IS NULL
        AND v.gueltig_bis IS NOT NULL
        AND v.gueltig_bis BETWEEN CURRENT_DATE AND CURRENT_DATE + 90
        -- Schon verlaengert: eine SPAETER beginnende Vereinbarung derselben Art
        -- schliesst an (eine aeltere unbefristete ist keine Verlaengerung).
        AND NOT EXISTS (
          SELECT 1 FROM standort_vereinbarung folge
          WHERE folge.standort_id = v.standort_id
            AND folge.art = v.art
            AND folge.id <> v.id
            AND folge.storniert_am IS NULL
            AND folge.gueltig_von > v.gueltig_von
            AND folge.gueltig_von <= v.gueltig_bis + 1
            AND (folge.gueltig_bis IS NULL OR folge.gueltig_bis > v.gueltig_bis)
        )
      ORDER BY v.gueltig_bis
    LOOP
      -- Leitung wie leitungJeStandort() in standort.service.ts: besetzte
      -- Linienposition am Einrichtungsknoten (oder ihm zugeordnet), die dort
      -- oben steht; die oberste zuerst.
      SELECT b.id INTO v_empfaenger
      FROM (
        SELECT p.id AS position_id, ou.id AS unit_id
        FROM org_position p JOIN org_unit ou ON ou.id = p.org_unit_id
        WHERE ou.standort_id = r.standort_id
        UNION
        SELECT we.position_id, ou.id
        FROM org_position_weitere_einheit we JOIN org_unit ou ON ou.id = we.org_unit_id
        WHERE ou.standort_id = r.standort_id
      ) a
      JOIN org_position p ON p.id = a.position_id
      LEFT JOIN org_position eltern ON eltern.id = p.parent_position_id
      JOIN org_position_besetzung pb ON pb.position_id = p.id
        AND pb.gueltig_ab <= CURRENT_DATE AND (pb.gueltig_bis IS NULL OR pb.gueltig_bis >= CURRENT_DATE)
      JOIN benutzer b ON b.id = pb.benutzer_id AND b.aktiv
      WHERE p.aktiv AND p.typ = 'linie' AND NOT p.ist_sammelrang AND NOT p.ist_geplant
        AND (eltern.id IS NULL OR eltern.org_unit_id <> a.unit_id OR p.titel ~* '(leitung|stellv)')
      ORDER BY (eltern.id IS NULL OR eltern.org_unit_id <> a.unit_id) DESC,
               p.reihenfolge NULLS LAST, b.name
      LIMIT 1;

      IF v_empfaenger IS NULL THEN
        SELECT b.id INTO v_empfaenger FROM benutzer b WHERE b.id = r.erstellt_von AND b.aktiv;
      END IF;
      CONTINUE WHEN v_empfaenger IS NULL;

      v_stufe := CASE WHEN r.tage <= 30 THEN 30 WHEN r.tage <= 60 THEN 60 ELSE 90 END;

      FOREACH s IN ARRAY ARRAY[90, 60, 30] LOOP
        CONTINUE WHEN s < r.tage;

        INSERT INTO standort_vereinbarung_erinnerung (mandant_id, vereinbarung_id, stufe_tage)
        VALUES (m, r.id, s)
        ON CONFLICT (vereinbarung_id, stufe_tage) DO NOTHING
        RETURNING id INTO v_eingefuegt;

        IF v_eingefuegt IS NOT NULL AND s = v_stufe THEN
          INSERT INTO aufgabe (mandant_id, titel, beschreibung, prioritaet, faellig_am, zimmer_id, erstellt_von)
          VALUES (
            m,
            format('%s: %s endet in %s Tagen', r.standort_name,
              CASE r.art
                WHEN 'leistungsvereinbarung' THEN 'Leistungsvereinbarung'
                WHEN 'verguetungsvereinbarung' THEN 'Vergütungsvereinbarung'
                WHEN 'betriebserlaubnis' THEN 'Betriebserlaubnis'
                ELSE 'Vereinbarung'
              END,
              r.tage),
            format(
              'Die Vereinbarung mit %s läuft am %s aus. Bitte rechtzeitig die Verlängerung klären und die Folgevereinbarung im Standort-Steckbrief erfassen.',
              r.partner, to_char(r.gueltig_bis, 'DD.MM.YYYY')
            ),
            CASE s WHEN 30 THEN 'hoch' ELSE 'normal' END::aufgabe_prioritaet,
            GREATEST(CURRENT_DATE, r.gueltig_bis - CASE s WHEN 90 THEN 60 WHEN 60 THEN 30 ELSE 14 END),
            NULL,
            v_empfaenger
          )
          RETURNING id INTO v_aufgabe;

          INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id) VALUES (m, v_aufgabe, v_empfaenger);
          UPDATE standort_vereinbarung_erinnerung SET aufgabe_id = v_aufgabe WHERE id = v_eingefuegt;
          v_zaehler := v_zaehler + 1;
        END IF;
        v_eingefuegt := NULL;
      END LOOP;
      v_empfaenger := NULL;
    END LOOP;

    IF v_zaehler > 0 THEN
      mandant_id := m;
      aufgaben := v_zaehler;
      RETURN NEXT;
    END IF;
  END LOOP;
END;
$$;
