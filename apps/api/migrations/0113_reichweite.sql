-- Reichweite je Account-Typ (Entscheidung Dennis 13.12.2026 nach dem neuen
-- Rechte-Editor). Bis hierher hatte jede Rechte-Zeile einen Scope, der nirgends
-- wirkte (rechte.service.ts: hatRecht ist "unabhaengig vom Scope"). Was jemand
-- sieht, bestimmt allein die Standort-Sicht aus 0084. Die Luecke daran: externe
-- Account-Typen sollten laut Fachkonzept nur objektbezogen sehen (Scope
-- 'assigned', Trigger in 0041) -- tatsaechlich sahen sie alle Akten ihrer
-- Standort-Sicht, ohne feste Sicht und mit Traeger-Schalter AUS also alle Akten
-- des Traegers.
--
-- Statt den Scope je Recht wirksam zu machen (jede Liste haette eine zweite
-- Regel neben der Standort-Sicht gebraucht), gibt es EINEN Wert je Account-Typ:
--   'standort'  wie bisher: die Standort-Sicht aus 0084
--   'eigene'    nur Klient:innen, deren Bezugsbetreuung die Person hat; keine
--               Einrichtung, keine Zimmer- oder Hauslisten
-- Externe Typen sind immer 'eigene' (Trigger + CHECK unten).
--
-- Mehrere Raenge: "eigene" gilt nur, wenn ALLE heute gueltigen Besetzungen
-- 'eigene' sind und keine Vollzugriff hat. Ein zusaetzlicher interner Rang
-- erweitert also die Sicht, wie jedes andere Recht auch (Rechte addieren sich).
-- Ein Konto ohne Rang bleibt bei der bisherigen Regel.
--
-- Umgesetzt IN standort_sicht(): so greift es an der einen Stelle, die Akte,
-- Listen, Chat-Anfragen (0084) und die Vorschau unter Mitarbeitende schon
-- gemeinsam benutzen. Die eigenen Klient:innen kommen ueber die
-- Bezugsbetreuung herein, die klientZugriffSql() schon kennt; fuer Listen
-- ergaenzt standort-restriction.ts dieselbe Bedingung.

ALTER TABLE account_typ ADD COLUMN reichweite text NOT NULL DEFAULT 'standort'
  CHECK (reichweite IN ('standort', 'eigene'));

UPDATE account_typ SET reichweite = 'eigene' WHERE kategorie = 'extern';

ALTER TABLE account_typ ADD CONSTRAINT account_typ_extern_nur_eigene
  CHECK (kategorie = 'intern' OR reichweite = 'eigene');

-- Beim Anlegen muss niemand daran denken: ein externer Typ ist immer 'eigene'.
-- Der CHECK oben faengt danach jedes UPDATE ab, das es wieder oeffnen will.
CREATE FUNCTION account_typ_reichweite_extern() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kategorie = 'extern' THEN
    NEW.reichweite := 'eigene';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER account_typ_reichweite_extern
  BEFORE INSERT ON account_typ
  FOR EACH ROW EXECUTE FUNCTION account_typ_reichweite_extern();

-- true = die Person sieht nur eigene Klient:innen. Dieselben "heute gueltigen
-- Besetzungen" wie die Rechte-Engine und standort_sicht_anker().
CREATE FUNCTION benutzer_nur_eigene(p_benutzer uuid) RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(bool_and(a.reichweite = 'eigene' AND NOT a.ist_vollzugriff), false)
  FROM org_position_besetzung pb
  JOIN org_position p ON p.id = pb.position_id AND p.aktiv
  JOIN account_typ a ON a.id = p.account_typ_id
  WHERE pb.benutzer_id = p_benutzer
    AND pb.gueltig_ab <= CURRENT_DATE AND (pb.gueltig_bis IS NULL OR pb.gueltig_bis >= CURRENT_DATE);
$$;

GRANT EXECUTE ON FUNCTION benutzer_nur_eigene(uuid) TO zimmerakte_app;

-- Rumpf wie 0084, nur der neue erste Zweig.
CREATE OR REPLACE FUNCTION standort_sicht(p_benutzer uuid, p_aus_rang boolean)
RETURNS TABLE (standort_id uuid, herkunft text, delegation_id uuid)
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_alle boolean := false;
BEGIN
  -- NEU (0113): Reichweite "nur eigene Klient:innen" -- keine Einrichtung,
  -- auch keine feste Sicht und keine aus einer Vertretung. Was die Person
  -- sieht, kommt allein ueber die Bezugsbetreuung (standort-restriction.ts).
  IF benutzer_nur_eigene(p_benutzer) THEN
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM benutzer_standort bs WHERE bs.benutzer_id = p_benutzer) THEN
    RETURN QUERY SELECT bs.standort_id, 'fest'::text, NULL::uuid
                 FROM benutzer_standort bs WHERE bs.benutzer_id = p_benutzer;
  ELSIF NOT p_aus_rang THEN
    v_alle := true;
  ELSIF EXISTS (
    SELECT 1
    FROM org_position_besetzung pb
    JOIN org_position p ON p.id = pb.position_id AND p.aktiv
    JOIN account_typ a ON a.id = p.account_typ_id
    WHERE pb.benutzer_id = p_benutzer AND a.ist_vollzugriff
      AND pb.gueltig_ab <= CURRENT_DATE AND (pb.gueltig_bis IS NULL OR pb.gueltig_bis >= CURRENT_DATE)
  ) THEN
    v_alle := true;
  ELSE
    IF EXISTS (SELECT 1 FROM standort_sicht_anker(p_benutzer) a JOIN org_unit ou ON ou.id = a.u WHERE ou.typ = 'traeger') THEN
      v_alle := true;
    ELSE
      RETURN QUERY
      -- Anker in einer Einrichtung (die Einrichtung selbst oder darunter)
      SELECT DISTINCT ou.standort_id, 'rang'::text, NULL::uuid
      FROM standort_sicht_anker(p_benutzer) a
      JOIN org_unit_closure c ON c.descendant_id = a.u
      JOIN org_unit ou ON ou.id = c.ancestor_id AND ou.typ = 'einrichtung'
      UNION
      -- Anker oberhalb der Einrichtungen (Bereich): alle darunter
      SELECT DISTINCT ou.standort_id, 'rang'::text, NULL::uuid
      FROM standort_sicht_anker(p_benutzer) a
      JOIN org_unit_closure c ON c.ancestor_id = a.u
      JOIN org_unit ou ON ou.id = c.descendant_id AND ou.typ = 'einrichtung'
      WHERE NOT EXISTS (
        SELECT 1 FROM org_unit_closure c2 JOIN org_unit o2 ON o2.id = c2.ancestor_id
        WHERE c2.descendant_id = a.u AND o2.typ = 'einrichtung'
      );
    END IF;
  END IF;

  IF v_alle THEN
    RETURN QUERY SELECT NULL::uuid, 'alle'::text, NULL::uuid;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT ds.standort_id, 'vertretung'::text, d.id
  FROM delegation d
  JOIN delegation_standort ds ON ds.delegation_id = d.id
  WHERE d.vertreter_benutzer_id = p_benutzer
    AND d.status = 'genehmigt'
    AND d.von <= CURRENT_DATE AND d.bis >= CURRENT_DATE;
END;
$$;

