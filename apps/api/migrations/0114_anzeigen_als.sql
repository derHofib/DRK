-- Modus "Anzeigen als" (Admin-Konsole, Wunsch Dennis 18.12.2026): eine
-- Person mit dem Recht organigramm.manage-permissions sieht hecaso so, wie
-- ein gewaehlter Account-Typ es sieht. Die Rechte loest RechteService in
-- TypeScript auf; die Reichweite (nur eigene Klient:innen oder Standorte)
-- steckt aber in SQL-Funktionen, die RLS-nahe Abfragen benutzen. Deshalb
-- hier: beide lesen den simulierten Typ, wenn er gesetzt ist.
--
-- app.anzeigen_als setzt DatabaseService.withTenant() aus dem Tenant-
-- Kontext; gefuellt wird er nur nach den Pruefungen in
-- src/auth/anzeigen-als.ts (Recht, Vollzugriff-Schutz, nur lesende
-- Anfragen). Die Funktionen wirken NUR fuer die anfragende Person selbst
-- (p_benutzer = app.benutzer_id) -- fragt etwas nach der Sicht einer
-- anderen Person (Mitarbeiterliste "sieht ..."), bleibt deren echte Sicht.
--
-- Bewusst keine neue Tabelle: der Modus ist ein Zustand der Anfrage, nicht
-- des Traegers.

CREATE FUNCTION benutzer_anzeigen_als(p_benutzer uuid) RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT NULLIF(current_setting('app.anzeigen_als', true), '')::uuid
  WHERE p_benutzer = NULLIF(current_setting('app.benutzer_id', true), '')::uuid;
$$;

GRANT EXECUTE ON FUNCTION benutzer_anzeigen_als(uuid) TO zimmerakte_app;

-- Wie 0113, plus der simulierte Typ: dann zaehlt nur dessen Reichweite.
CREATE OR REPLACE FUNCTION benutzer_nur_eigene(p_benutzer uuid) RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN benutzer_anzeigen_als(p_benutzer) IS NOT NULL THEN (
      SELECT COALESCE(bool_and(a.reichweite = 'eigene' AND NOT a.ist_vollzugriff), false)
      FROM account_typ a WHERE a.id = benutzer_anzeigen_als(p_benutzer)
    )
    ELSE (
      SELECT COALESCE(bool_and(a.reichweite = 'eigene' AND NOT a.ist_vollzugriff), false)
      FROM org_position_besetzung pb
      JOIN org_position p ON p.id = pb.position_id AND p.aktiv
      JOIN account_typ a ON a.id = p.account_typ_id
      WHERE pb.benutzer_id = p_benutzer
        AND pb.gueltig_ab <= CURRENT_DATE AND (pb.gueltig_bis IS NULL OR pb.gueltig_bis >= CURRENT_DATE)
    )
  END;
$$;

-- Rumpf wie 0113. Geaendert: der Vollzugriff-Zweig fragt beim simulierten
-- Typ dessen ist_vollzugriff statt der echten Besetzung (sonst saehe die
-- Geschaeftsfuehrung als "Mitarbeiter" weiter alle Standorte), und
-- Vertretungen fallen im Modus weg (gezeigt wird der Typ, nicht die
-- Person). Anker und feste Standorte bleiben die eigenen: der Typ sitzt
-- gedanklich auf dem eigenen Platz im Organigramm.
CREATE OR REPLACE FUNCTION standort_sicht(p_benutzer uuid, p_aus_rang boolean)
RETURNS TABLE (standort_id uuid, herkunft text, delegation_id uuid)
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_alle boolean := false;
  v_simuliert uuid := benutzer_anzeigen_als(p_benutzer);
BEGIN
  IF benutzer_nur_eigene(p_benutzer) THEN
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM benutzer_standort bs WHERE bs.benutzer_id = p_benutzer) THEN
    RETURN QUERY SELECT bs.standort_id, 'fest'::text, NULL::uuid
                 FROM benutzer_standort bs WHERE bs.benutzer_id = p_benutzer;
  ELSIF NOT p_aus_rang THEN
    v_alle := true;
  ELSIF (v_simuliert IS NOT NULL AND EXISTS (SELECT 1 FROM account_typ a WHERE a.id = v_simuliert AND a.ist_vollzugriff))
     OR (v_simuliert IS NULL AND EXISTS (
    SELECT 1
    FROM org_position_besetzung pb
    JOIN org_position p ON p.id = pb.position_id AND p.aktiv
    JOIN account_typ a ON a.id = p.account_typ_id
    WHERE pb.benutzer_id = p_benutzer AND a.ist_vollzugriff
      AND pb.gueltig_ab <= CURRENT_DATE AND (pb.gueltig_bis IS NULL OR pb.gueltig_bis >= CURRENT_DATE)
  )) THEN
    v_alle := true;
  ELSE
    IF EXISTS (SELECT 1 FROM standort_sicht_anker(p_benutzer) a JOIN org_unit ou ON ou.id = a.u WHERE ou.typ = 'traeger') THEN
      v_alle := true;
    ELSE
      RETURN QUERY
      SELECT DISTINCT ou.standort_id, 'rang'::text, NULL::uuid
      FROM standort_sicht_anker(p_benutzer) a
      JOIN org_unit_closure c ON c.descendant_id = a.u
      JOIN org_unit ou ON ou.id = c.ancestor_id AND ou.typ = 'einrichtung'
      UNION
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

  IF v_simuliert IS NOT NULL THEN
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
