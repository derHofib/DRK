-- Aufgaben-Topf (Konzept /mnt/project-files/aufgaben-topf/konzept-aufgaben-topf.md,
-- freigegeben von Dennis am 11.12.2026): Die Leitung legt eine Aufgabe fuer
-- das ganze Haus in den Topf ("Muell rausbringen"), alle dort sehen sie,
-- GENAU EINE Person uebernimmt.
--
-- Das meiste gab es schon: eine Aufgabe mit Ort ohne Zustaendige stand unter
-- "Im Team" und liess sich uebernehmen. Drei Dinge fehlten und brauchen
-- einen gespeicherten Unterschied zur gewoehnlichen Aufgabe:
--
--   1. Genau eine Person. Bei einer gewoehnlichen Aufgabe darf man
--      "mitmachen" (gemeinsame Aufgabe, 0096); beim Topf tippen zwei
--      gleichzeitig und es soll trotzdem nur eine:r gewinnen. Das haelt der
--      Trigger unten fest, nicht der Service: zwei gleichzeitige Anfragen
--      sehen im Service beide "noch frei" (gleiches Prinzip wie der
--      Kapazitaets-Trigger in 0032).
--   2. Wiederholung. Die naechste Runde einer Topf-Aufgabe gehoert wieder
--      niemandem; ohne Merkmal wuerde sie die Zustaendigen erben (0089).
--   3. Verlauf. Die Leitung sieht, wer uebernommen und wer zurueckgegeben
--      hat.
--
-- Bewusst KEIN zweiter Status "liegt im Topf / vergeben": ob eine Aufgabe
-- gerade frei ist, ergibt sich aus aufgabe_zustaendig (CLAUDE.md, Regel 4).
-- topf sagt nur, nach welchen Regeln sie vergeben wird.

ALTER TABLE aufgabe ADD COLUMN topf boolean NOT NULL DEFAULT false;

-- Spaltenrechte wie in 0097: die Oberflaeche legt in den Topf und nimmt
-- heraus, also darf die App-Rolle genau diese Spalte schreiben.
GRANT INSERT (topf), UPDATE (topf) ON aufgabe TO zimmerakte_app;

-- Persoenliche Aufgaben sieht nur, wer sie angelegt hat oder zustaendig ist
-- (RLS 0096) -- im Topf saehe sie also niemand.
ALTER TABLE aufgabe ADD CONSTRAINT aufgabe_topf_braucht_bezug
  CHECK (NOT topf OR zimmer_id IS NOT NULL OR raum_id IS NOT NULL OR standort_id IS NOT NULL OR klient_id IS NOT NULL);

-- Was bisher ohne Zustaendige unter "Im Team" stand, wurde genau so
-- behandelt: es wird Topf-Aufgabe (Konzept, Frage 6).
UPDATE aufgabe a SET topf = true
WHERE a.erledigt_am IS NULL
  AND (a.zimmer_id IS NOT NULL OR a.raum_id IS NOT NULL OR a.standort_id IS NOT NULL OR a.klient_id IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM aufgabe_zustaendig az WHERE az.aufgabe_id = a.id);

-- ---------------------------------------------------------------------------
-- Genau eine Person
-- ---------------------------------------------------------------------------
-- Gezaehlt werden nur Zuweisungen von Menschen (herkunft IS NULL). Was eine
-- Regel dazuholt -- vor allem das Nachfassen an die Leitung (0098) --, ist
-- keine Uebernahme: die Leitung soll die liegengebliebene Aufgabe sehen,
-- ohne sie damit aus dem Topf zu nehmen, und der stuendliche Lauf darf an
-- dieser Stelle nie scheitern.
--
-- FOR UPDATE auf der Aufgabe reiht gleichzeitige Uebernahmen hintereinander:
-- die zweite wartet, bis die erste fertig ist, und sieht sie dann (READ
-- COMMITTED, jede Abfrage im Trigger mit eigenem Snapshot).
CREATE FUNCTION aufgabe_topf_eine_person() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_topf boolean;
BEGIN
  IF NEW.herkunft IS NOT NULL THEN
    RETURN NEW;
  END IF;
  SELECT topf INTO v_topf FROM aufgabe WHERE id = NEW.aufgabe_id FOR UPDATE;
  IF v_topf AND EXISTS (
    SELECT 1 FROM aufgabe_zustaendig
    WHERE aufgabe_id = NEW.aufgabe_id AND herkunft IS NULL AND benutzer_id <> NEW.benutzer_id
  ) THEN
    RAISE EXCEPTION 'Eine Aufgabe aus dem Topf hat genau eine Person.' USING ERRCODE = 'ZT001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER aufgabe_topf_eine_person
  BEFORE INSERT ON aufgabe_zustaendig
  FOR EACH ROW EXECUTE FUNCTION aufgabe_topf_eine_person();

-- Eine Aufgabe in den Topf zu legen, die schon zwei Personen hat, waere
-- derselbe Widerspruch von der anderen Seite.
CREATE FUNCTION aufgabe_topf_umstellen() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.topf AND NOT OLD.topf AND (
    SELECT count(*) FROM aufgabe_zustaendig WHERE aufgabe_id = NEW.id AND herkunft IS NULL
  ) > 1 THEN
    RAISE EXCEPTION 'Eine Aufgabe aus dem Topf hat genau eine Person.' USING ERRCODE = 'ZT001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER aufgabe_topf_umstellen
  BEFORE UPDATE OF topf ON aufgabe
  FOR EACH ROW EXECUTE FUNCTION aufgabe_topf_umstellen();

-- ---------------------------------------------------------------------------
-- Regeln: Empfaenger "Team der Einrichtung" heisst jetzt Topf
-- ---------------------------------------------------------------------------
-- Ein Trigger statt einer neuen Fassung von aufgabe_regeln_mandant(): die
-- Funktion ist lang, und das Einzige, was sich aendert, ist dieses Merkmal.
-- Nur wenn "team" der EINZIGE Empfaenger ist -- mit einer Rolle daneben hat
-- die Aufgabe ja schon jemanden.
CREATE FUNCTION aufgabe_topf_aus_regel() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.regel_id IS NOT NULL
     AND (NEW.zimmer_id IS NOT NULL OR NEW.raum_id IS NOT NULL OR NEW.standort_id IS NOT NULL OR NEW.klient_id IS NOT NULL)
     AND EXISTS (SELECT 1 FROM aufgabe_regel r WHERE r.id = NEW.regel_id AND r.empfaenger = ARRAY['team']::text[]) THEN
    NEW.topf := true;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER aufgabe_topf_aus_regel
  BEFORE INSERT ON aufgabe
  FOR EACH ROW EXECUTE FUNCTION aufgabe_topf_aus_regel();

-- ---------------------------------------------------------------------------
-- Verlauf: wer hat uebernommen, wer zurueckgegeben
-- ---------------------------------------------------------------------------
-- Nur anfuegen (Regel 5): ein Verlauf, den man umschreiben kann, beweist
-- nichts. benutzer_id ist die Person, um die es geht; von_benutzer_id, wer
-- es getan hat (gleich bei "uebernommen", verschieden bei "zugeteilt" durch
-- die Leitung).
CREATE TABLE aufgabe_verlauf (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id      uuid NOT NULL REFERENCES mandant(id),
  aufgabe_id      uuid NOT NULL,
  art             text NOT NULL CHECK (art IN ('uebernommen', 'zurueckgegeben', 'zugeteilt')),
  benutzer_id     uuid NOT NULL,
  von_benutzer_id uuid NOT NULL,
  am              timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (aufgabe_id, mandant_id) REFERENCES aufgabe (id, mandant_id) ON DELETE CASCADE,
  FOREIGN KEY (benutzer_id, mandant_id) REFERENCES benutzer (id, mandant_id),
  FOREIGN KEY (von_benutzer_id, mandant_id) REFERENCES benutzer (id, mandant_id)
);

CREATE INDEX aufgabe_verlauf_aufgabe_idx ON aufgabe_verlauf (aufgabe_id, am);

ALTER TABLE aufgabe_verlauf ENABLE ROW LEVEL SECURITY;
ALTER TABLE aufgabe_verlauf FORCE ROW LEVEL SECURITY;
-- Wie aufgabe_zustaendig: nur der Mandant. Gelesen wird ausschliesslich
-- ueber eine Aufgabe, die der Service vorher auf Sichtbarkeit prueft.
CREATE POLICY aufgabe_verlauf_isolation ON aufgabe_verlauf
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

REVOKE UPDATE, DELETE ON aufgabe_verlauf FROM zimmerakte_app;
