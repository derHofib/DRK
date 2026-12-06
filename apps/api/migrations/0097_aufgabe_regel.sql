-- Aufgaben nach Regeln, Stufe 2 (Konzept "Automatische Aufgaben nach Regeln",
-- freigegeben 05.12.2026).
--
-- Warum so:
-- - Eine Regel ist Konfiguration (aufgabe_regel), was sie angelegt hat, steht
--   in aufgabe_regel_fall -- genau EINE Zeile je Regel und Fall (UNIQUE).
--   Damit legt ein zweiter Lauf nie eine zweite Aufgabe an, auch wenn die
--   erste schon erledigt oder geloescht ist. Dasselbe Muster wie
--   kostenuebernahme_erinnerung (0071) und standort_vereinbarung_erinnerung
--   (0081), nur allgemein.
-- - Keine zweite Aufgabentabelle: eine Aufgabe aus einer Regel ist eine
--   ganz normale Aufgabe mit regel_id/regel_fall_id. erstellt_von darf dann
--   leer sein -- bisher musste ersatzweise irgendeine Person eingetragen
--   werden, die die Aufgabe nie angelegt hat.
-- - Die Ausloeser sind eine feste, hier geprueft programmierte Liste
--   (aufgabe_ausloeser_faelle). Freie Formeln gibt es bewusst nicht: jeder
--   Ausloeser liest Daten vieler Menschen.
-- - "Auszug geplant am" ist ein EIGENES Feld. belegung.auszug in der
--   Zukunft behandeln viele Stellen schon als ausgezogen, andere noch als
--   wohnhaft (Befund im Konzept); das neue Feld aendert an keiner davon etwas.
-- - Der Lauf ist wie die bestehenden Erinnerungen eine SECURITY-DEFINER-
--   Funktion ohne Parameter; die App-Rolle darf in aufgabe_regel_fall nichts
--   schreiben, also auch keine Faelle vortaeuschen oder loeschen.
-- - Platzhalter ({klient}, {datum}, {einrichtung}) bleiben im Text stehen und
--   werden beim LESEN gefuellt (CLAUDE.md Regel 6): der Name verschwindet so
--   mit der Anonymisierung, Initialen greifen, und ein verschobener Auszug
--   zeigt sofort das neue Datum.

-- --- Geplanter Auszug --------------------------------------------------------
ALTER TABLE belegung ADD COLUMN auszug_geplant date;
ALTER TABLE belegung ADD CONSTRAINT belegung_auszug_geplant_nach_einzug
  CHECK (auszug_geplant IS NULL OR auszug_geplant > einzug);
GRANT UPDATE (auszug_geplant) ON belegung TO zimmerakte_app;

-- --- Regeln --------------------------------------------------------------------
CREATE TABLE aufgabe_regel (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id       uuid NOT NULL REFERENCES mandant(id),
  name             text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  aktiv            boolean NOT NULL DEFAULT false,
  -- Ab wann die Regel laeuft: nur Faelle ab hier, keine Aufgaben fuer
  -- laengst Vergangenes beim Einschalten (siehe nachholen).
  aktiv_seit       timestamptz,
  ausloeser        text NOT NULL CHECK (ausloeser IN (
                     'auszug_geplant', 'einzug', 'kostenuebernahme_ende',
                     'hilfeplan_ende', 'hilfeplan_gespraech', 'hilfeplan_ziel',
                     'geburtstag', 'vereinbarung_ende')),
  abstand_wert     integer NOT NULL CHECK (abstand_wert BETWEEN 0 AND 365),
  abstand_einheit  text NOT NULL CHECK (abstand_einheit IN ('tage', 'wochen', 'monate')),
  richtung         text NOT NULL CHECK (richtung IN ('vor', 'nach')),
  alle_standorte   boolean NOT NULL DEFAULT true,
  titel            text NOT NULL CHECK (length(btrim(titel)) BETWEEN 1 AND 200),
  beschreibung     text CHECK (beschreibung IS NULL OR length(beschreibung) <= 2000),
  prioritaet       aufgabe_prioritaet NOT NULL DEFAULT 'normal',
  schritte         text[] NOT NULL DEFAULT '{}' CHECK (cardinality(schritte) <= 20),
  empfaenger       text[] NOT NULL CHECK (
                     cardinality(empfaenger) BETWEEN 1 AND 5
                     AND empfaenger <@ ARRAY['bezugsbetreuung', 'einrichtungsleitung', 'bereichsleitung', 'person', 'team']::text[]),
  empfaenger_benutzer_id uuid,
  -- false: EINE gemeinsame Aufgabe, ein Haken fuer alle (Vorschlag im
  -- Konzept). true: jede Person eine eigene.
  je_person        boolean NOT NULL DEFAULT false,
  -- Faellig n Tage nach dem Anlegen oder n Tage vor dem Stichtag
  -- (negativ = danach). Beim Stichtag wandert die Frist mit.
  faellig_bezug    text NOT NULL DEFAULT 'anlage' CHECK (faellig_bezug IN ('anlage', 'stichtag')),
  faellig_tage     integer NOT NULL DEFAULT 7 CHECK (faellig_tage BETWEEN -365 AND 365),
  -- Wird der Stichtag erst kurzfristig eingetragen, entsteht die Aufgabe
  -- sofort statt gar nicht.
  nachholen        boolean NOT NULL DEFAULT true,
  vorlage          text,
  erstellt_von     uuid,
  erstellt_am      timestamptz NOT NULL DEFAULT now(),
  geaendert_von    uuid,
  geaendert_am     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT aufgabe_regel_id_mandant_uq UNIQUE (id, mandant_id),
  CONSTRAINT aufgabe_regel_person_fk FOREIGN KEY (empfaenger_benutzer_id, mandant_id) REFERENCES benutzer(id, mandant_id),
  CONSTRAINT aufgabe_regel_erstellt_fk FOREIGN KEY (erstellt_von, mandant_id) REFERENCES benutzer(id, mandant_id),
  CONSTRAINT aufgabe_regel_geaendert_fk FOREIGN KEY (geaendert_von, mandant_id) REFERENCES benutzer(id, mandant_id),
  CONSTRAINT aufgabe_regel_person_noetig CHECK (('person' = ANY(empfaenger)) = (empfaenger_benutzer_id IS NOT NULL)),
  CONSTRAINT aufgabe_regel_aktiv_seit CHECK (NOT aktiv OR aktiv_seit IS NOT NULL)
);
CREATE INDEX aufgabe_regel_aktiv_idx ON aufgabe_regel (mandant_id) WHERE aktiv;
ALTER TABLE aufgabe_regel ENABLE ROW LEVEL SECURITY;
ALTER TABLE aufgabe_regel FORCE ROW LEVEL SECURITY;
CREATE POLICY aufgabe_regel_isolation ON aufgabe_regel
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

CREATE TABLE aufgabe_regel_standort (
  mandant_id   uuid NOT NULL REFERENCES mandant(id),
  regel_id     uuid NOT NULL,
  standort_id  uuid NOT NULL,
  PRIMARY KEY (regel_id, standort_id),
  CONSTRAINT aufgabe_regel_standort_regel_fk FOREIGN KEY (regel_id, mandant_id) REFERENCES aufgabe_regel(id, mandant_id) ON DELETE CASCADE,
  CONSTRAINT aufgabe_regel_standort_standort_fk FOREIGN KEY (standort_id, mandant_id) REFERENCES standort(id, mandant_id)
);
ALTER TABLE aufgabe_regel_standort ENABLE ROW LEVEL SECURITY;
ALTER TABLE aufgabe_regel_standort FORCE ROW LEVEL SECURITY;
CREATE POLICY aufgabe_regel_standort_isolation ON aufgabe_regel_standort
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE ON aufgabe_regel_standort FROM zimmerakte_app;

-- Ein Fall je Regel: fuer wen, zu welchem Stichtag. Kein ON DELETE CASCADE
-- von der Regel: eine Regel mit angelegten Aufgaben laesst sich deshalb
-- nicht loeschen, nur ausschalten (Konzept) -- die Datenbank sagt Nein.
CREATE TABLE aufgabe_regel_fall (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id      uuid NOT NULL REFERENCES mandant(id),
  regel_id        uuid NOT NULL,
  fall_schluessel text NOT NULL,
  klient_id       uuid,
  standort_id     uuid,
  stichtag        date NOT NULL,
  angelegt_am     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT aufgabe_regel_fall_id_mandant_uq UNIQUE (id, mandant_id),
  CONSTRAINT aufgabe_regel_fall_einmal UNIQUE (regel_id, fall_schluessel),
  CONSTRAINT aufgabe_regel_fall_regel_fk FOREIGN KEY (regel_id, mandant_id) REFERENCES aufgabe_regel(id, mandant_id),
  CONSTRAINT aufgabe_regel_fall_klient_fk FOREIGN KEY (klient_id, mandant_id) REFERENCES klient(id, mandant_id),
  CONSTRAINT aufgabe_regel_fall_standort_fk FOREIGN KEY (standort_id, mandant_id) REFERENCES standort(id, mandant_id)
);
ALTER TABLE aufgabe_regel_fall ENABLE ROW LEVEL SECURITY;
ALTER TABLE aufgabe_regel_fall FORCE ROW LEVEL SECURITY;
CREATE POLICY aufgabe_regel_fall_isolation ON aufgabe_regel_fall
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE INSERT, UPDATE, DELETE ON aufgabe_regel_fall FROM zimmerakte_app;

-- --- Aufgabe: Herkunft aus einer Regel, "entfallen" ---------------------------
ALTER TABLE aufgabe
  ADD COLUMN regel_id uuid,
  ADD COLUMN regel_fall_id uuid,
  ADD COLUMN entfallen_am timestamptz,
  ADD CONSTRAINT aufgabe_regel_fk FOREIGN KEY (regel_id, mandant_id) REFERENCES aufgabe_regel(id, mandant_id),
  ADD CONSTRAINT aufgabe_regel_fall_fk FOREIGN KEY (regel_fall_id, mandant_id) REFERENCES aufgabe_regel_fall(id, mandant_id);
ALTER TABLE aufgabe ALTER COLUMN erstellt_von DROP NOT NULL;
ALTER TABLE aufgabe ADD CONSTRAINT aufgabe_herkunft CHECK (erstellt_von IS NOT NULL OR regel_id IS NOT NULL);
-- Entfallen (Auszug zurueckgenommen, Kostenuebernahme verlaengert) zaehlt
-- wie erledigt -- so bleibt "offen" an jeder Stelle erledigt_am IS NULL --,
-- aber ohne Person, die es erledigt haette.
ALTER TABLE aufgabe DROP CONSTRAINT aufgabe_check;
ALTER TABLE aufgabe ADD CONSTRAINT aufgabe_erledigt_oder_entfallen CHECK (
  (erledigt_von IS NULL OR erledigt_am IS NOT NULL)
  AND (erledigt_am IS NULL OR erledigt_von IS NOT NULL OR entfallen_am IS NOT NULL)
  AND (entfallen_am IS NULL OR (erledigt_am IS NOT NULL AND erledigt_von IS NULL))
);
CREATE INDEX aufgabe_regel_fall_offen_idx ON aufgabe (regel_fall_id) WHERE erledigt_am IS NULL;

-- Herkunft, Regel und "entfallen" setzt nur der Lauf: die App-Rolle darf
-- genau die Spalten aendern, die die Oberflaeche aendert.
REVOKE UPDATE ON aufgabe FROM zimmerakte_app;
GRANT UPDATE (titel, beschreibung, prioritaet, faellig_am, faellig_um, wiederholung,
              wiederholung_intervall, wiederholung_anker, erledigt_am, erledigt_von)
  ON aufgabe TO zimmerakte_app;
REVOKE INSERT ON aufgabe FROM zimmerakte_app;
GRANT INSERT (mandant_id, titel, beschreibung, prioritaet, faellig_am, faellig_um, zimmer_id,
              erstellt_von, standort_id, raum_id, klient_id, wiederholung, wiederholung_intervall,
              wiederholung_anker, vorgaenger_id, klient_eintrag_id)
  ON aufgabe TO zimmerakte_app;

-- Aus welcher Rolle eine Person zustaendig ist. Gesetzt nur bei Aufgaben
-- aus Regeln: der Lauf ersetzt dann bei einem Wechsel (neue Bezugsbetreuung,
-- neue Leitung) genau diese Zeilen. Wer sich selbst dazunimmt, hat keine
-- Herkunft und bleibt.
ALTER TABLE aufgabe_zustaendig ADD COLUMN herkunft text
  CHECK (herkunft IS NULL OR herkunft IN ('bezugsbetreuung', 'einrichtungsleitung', 'bereichsleitung', 'person'));

-- --- Schritte ----------------------------------------------------------------
CREATE TABLE aufgabe_schritt (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id   uuid NOT NULL REFERENCES mandant(id),
  aufgabe_id   uuid NOT NULL,
  position     integer NOT NULL CHECK (position BETWEEN 1 AND 20),
  text         text NOT NULL CHECK (length(btrim(text)) BETWEEN 1 AND 200),
  erledigt_von uuid,
  erledigt_am  timestamptz,
  UNIQUE (aufgabe_id, position),
  CHECK ((erledigt_von IS NULL) = (erledigt_am IS NULL)),
  CONSTRAINT aufgabe_schritt_aufgabe_fk FOREIGN KEY (aufgabe_id, mandant_id) REFERENCES aufgabe(id, mandant_id) ON DELETE CASCADE,
  CONSTRAINT aufgabe_schritt_erledigt_fk FOREIGN KEY (erledigt_von, mandant_id) REFERENCES benutzer(id, mandant_id)
);
ALTER TABLE aufgabe_schritt ENABLE ROW LEVEL SECURITY;
ALTER TABLE aufgabe_schritt FORCE ROW LEVEL SECURITY;
-- Ein Schritt ist sichtbar, wenn seine Aufgabe sichtbar ist: die Unterabfrage
-- laeuft selbst unter der Policy von aufgabe (persoenliche Aufgaben bleiben
-- privat, auch ihre Schritte).
CREATE POLICY aufgabe_schritt_isolation ON aufgabe_schritt
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid
         AND EXISTS (SELECT 1 FROM aufgabe a WHERE a.id = aufgabe_schritt.aufgabe_id));
REVOKE UPDATE ON aufgabe_schritt FROM zimmerakte_app;
GRANT UPDATE (erledigt_von, erledigt_am) ON aufgabe_schritt TO zimmerakte_app;

-- --- Recht "Aufgabenregeln verwalten" ------------------------------------------
-- Neue Rechte sind ohne Zeile ein impliziter Deny. Vorschlag im Konzept:
-- Geschaeftsfuehrung und Bereichsleitung (Vollzugriff ist ohnehin frei), dazu
-- jeder Account-Typ, der die Datenschutz-Einstellungen des Traegers bearbeitet
-- (Traegerebene, wie 0090). Danach frei in der Rechtematrix.
INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt)
SELECT r.mandant_id, r.account_typ_id, 'aufgaben', 'regeln-verwalten', r.scope, r.erlaubt
FROM account_typ_recht r
WHERE r.modul = 'mandanten' AND r.aktion = 'datenschutz-bearbeiten'
ON CONFLICT (account_typ_id, modul, aktion) DO NOTHING;

-- --- Ausloeser: welche Faelle es gibt -----------------------------------------
-- SECURITY INVOKER: aus der App (Probelauf) gilt RLS, im Lauf (Eigentuemer)
-- filtert m. Fenster: ein Jahr zurueck, gut zwei voraus -- genug fuer
-- "12 Monate vor" und fuer Faelle, die gerade erst vorbei sind.
CREATE FUNCTION aufgabe_ausloeser_faelle(m uuid, p_ausloeser text)
RETURNS TABLE (fall_schluessel text, klient_id uuid, standort_id uuid, stichtag date)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  WITH aktiv AS (
    SELECT k.id FROM klient k
    WHERE k.mandant_id = m AND k.anonymisiert_am IS NULL AND k.archiviert_am IS NULL
  ),
  wohnt AS (
    -- Standort der Person: aktuelle Belegung, sonst die zuletzt begonnene.
    SELECT DISTINCT ON (b.klient_id) b.klient_id, z.standort_id
    FROM belegung b JOIN zimmer z ON z.id = b.zimmer_id
    WHERE b.mandant_id = m
    ORDER BY b.klient_id, (b.einzug <= CURRENT_DATE AND (b.auszug IS NULL OR b.auszug > CURRENT_DATE)) DESC, b.einzug DESC
  ),
  roh AS (
    SELECT 'belegung:' || b.id AS fall_schluessel, b.klient_id, z.standort_id, b.auszug_geplant AS stichtag
    FROM belegung b JOIN zimmer z ON z.id = b.zimmer_id
    WHERE p_ausloeser = 'auszug_geplant' AND b.mandant_id = m
      AND b.auszug_geplant IS NOT NULL
      -- Nach dem echten Auszug bleibt der Fall noch eine Weile bestehen:
      -- "Dauerauftraege stoppen" ist mit dem Auszugstag nicht von selbst erledigt.
      AND (b.auszug IS NULL OR b.auszug > CURRENT_DATE - 90)
    UNION ALL
    SELECT 'belegung:' || b.id, b.klient_id, z.standort_id, b.einzug
    FROM belegung b JOIN zimmer z ON z.id = b.zimmer_id
    WHERE p_ausloeser = 'einzug' AND b.mandant_id = m
    UNION ALL
    SELECT 'ku:' || ko.id, ko.klient_id, w.standort_id, ko.bis
    FROM kostenuebernahme ko LEFT JOIN wohnt w ON w.klient_id = ko.klient_id
    WHERE p_ausloeser = 'kostenuebernahme_ende' AND ko.mandant_id = m AND ko.bis IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM kostenuebernahme folge
        WHERE folge.klient_id = ko.klient_id AND folge.id <> ko.id
          AND folge.von <= ko.bis AND (folge.bis IS NULL OR folge.bis > ko.bis))
    UNION ALL
    SELECT 'hp:' || h.id, h.klient_id, w.standort_id, h.bis
    FROM hilfeplan h LEFT JOIN wohnt w ON w.klient_id = h.klient_id
    WHERE p_ausloeser = 'hilfeplan_ende' AND h.mandant_id = m AND h.bis IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM hilfeplan n WHERE n.klient_id = h.klient_id AND n.von > h.von)
    UNION ALL
    -- Mit Datum im Schluessel: ein neu vereinbartes Gespraech ist ein neuer
    -- Fall, die Aufgabe zum alten entfaellt.
    SELECT 'hpg:' || h.id || ':' || h.naechstes_gespraech, h.klient_id, w.standort_id, h.naechstes_gespraech
    FROM hilfeplan h LEFT JOIN wohnt w ON w.klient_id = h.klient_id
    WHERE p_ausloeser = 'hilfeplan_gespraech' AND h.mandant_id = m AND h.naechstes_gespraech IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM hilfeplan n WHERE n.klient_id = h.klient_id AND n.von > h.von)
    UNION ALL
    SELECT 'hpz:' || zi.id, zi.klient_id, w.standort_id, zi.faellig_am
    FROM hilfeplan_ziel zi LEFT JOIN wohnt w ON w.klient_id = zi.klient_id
    WHERE p_ausloeser = 'hilfeplan_ziel' AND zi.mandant_id = m AND zi.faellig_am IS NOT NULL AND zi.verworfen_am IS NULL
    UNION ALL
    -- Geburtstag je Jahr ein Fall; der 29. Februar faellt auf den 28.
    SELECT 'geb:' || k.id || ':' || j.jahr, k.id, w.standort_id,
           (k.geburtsdatum + make_interval(years => j.jahr - extract(year FROM k.geburtsdatum)::int))::date
    FROM klient k
    JOIN wohnt w ON w.klient_id = k.id
    CROSS JOIN (VALUES (extract(year FROM CURRENT_DATE)::int), (extract(year FROM CURRENT_DATE)::int + 1)) j(jahr)
    WHERE p_ausloeser = 'geburtstag' AND k.mandant_id = m AND k.geburtsdatum IS NOT NULL
      AND EXISTS (SELECT 1 FROM belegung b WHERE b.klient_id = k.id AND b.einzug <= CURRENT_DATE AND (b.auszug IS NULL OR b.auszug > CURRENT_DATE))
    UNION ALL
    SELECT 'sv:' || v.id, NULL::uuid, v.standort_id, v.gueltig_bis
    FROM standort_vereinbarung v
    WHERE p_ausloeser = 'vereinbarung_ende' AND v.mandant_id = m AND v.gueltig_bis IS NOT NULL AND v.storniert_am IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM standort_vereinbarung folge
        WHERE folge.standort_id = v.standort_id AND folge.art = v.art AND folge.id <> v.id
          AND folge.storniert_am IS NULL AND folge.gueltig_von > v.gueltig_von
          AND folge.gueltig_von <= v.gueltig_bis + 1
          AND (folge.gueltig_bis IS NULL OR folge.gueltig_bis > v.gueltig_bis))
  )
  SELECT r.fall_schluessel, r.klient_id, r.standort_id, r.stichtag
  FROM roh r
  WHERE r.stichtag BETWEEN CURRENT_DATE - 400 AND CURRENT_DATE + 800
    AND (r.klient_id IS NULL OR r.klient_id IN (SELECT id FROM aktiv))
$$;

CREATE FUNCTION aufgabe_regel_abstand(p_wert integer, p_einheit text)
RETURNS interval LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_einheit
    WHEN 'tage' THEN make_interval(days => p_wert)
    WHEN 'wochen' THEN make_interval(weeks => p_wert)
    ELSE make_interval(months => p_wert)
  END
$$;

-- Faelle einer (auch noch nicht gespeicherten) Regel mit dem Tag, an dem
-- die Aufgabe entsteht. Grundlage fuer Lauf UND Probelauf -- dieselbe
-- Rechnung, damit der Probelauf nichts anderes verspricht als der Lauf tut.
CREATE FUNCTION aufgabe_regel_kandidaten(m uuid, p_ausloeser text, p_wert integer, p_einheit text,
                                         p_richtung text, p_standorte uuid[])
RETURNS TABLE (fall_schluessel text, klient_id uuid, standort_id uuid, stichtag date, ausloese date)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT f.fall_schluessel, f.klient_id, f.standort_id, f.stichtag,
         CASE p_richtung
           WHEN 'vor' THEN (f.stichtag - aufgabe_regel_abstand(p_wert, p_einheit))::date
           ELSE (f.stichtag + aufgabe_regel_abstand(p_wert, p_einheit))::date
         END
  FROM aufgabe_ausloeser_faelle(m, p_ausloeser) f
  WHERE p_standorte IS NULL OR f.standort_id = ANY(p_standorte)
$$;

-- Ob fuer einen Fall JETZT eine Aufgabe entsteht. Puenktlich (seit die Regel
-- laeuft, eine Woche Toleranz fuer einen ausgefallenen Server) oder
-- nachgeholt: der Stichtag kam erst spaet dazu, ist aber noch nicht vorbei.
-- Nie fuer laengst Vergangenes -- sonst bekaeme beim Einschalten einer
-- Einzugsregel jede:r eine Aufgabe fuer den Einzug vor drei Jahren.
-- Eigene Funktion, damit Lauf und Probelauf dieselbe Bedingung pruefen.
CREATE FUNCTION aufgabe_regel_entsteht_jetzt(p_ausloese date, p_stichtag date, p_aktiv_seit date,
                                             p_nachholen boolean, p_richtung text)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT p_ausloese <= CURRENT_DATE
     AND ((p_ausloese >= p_aktiv_seit AND p_ausloese >= CURRENT_DATE - 7)
          OR (p_nachholen AND p_stichtag >= CASE p_richtung WHEN 'vor' THEN CURRENT_DATE ELSE p_aktiv_seit END))
$$;

-- --- Empfaenger -----------------------------------------------------------------
-- Leitung wie leitungFuerStandort() in protokoll-unterschrift.ts: Einrichtungs-
-- leitung am Einrichtungsknoten, Bereichsleitung dort oder darueber.
-- Stellvertretungen nur, wenn es keine Leitung selbst gibt.
CREATE FUNCTION aufgabe_leitung(m uuid, p_standort uuid, p_art text)
RETURNS uuid[]
LANGUAGE sql STABLE
SET search_path = public
AS $$
  WITH einheit AS (
    SELECT id FROM org_unit WHERE mandant_id = m AND standort_id = p_standort
  ), oben AS (
    SELECT c.ancestor_id AS id FROM org_unit_closure c WHERE c.descendant_id IN (SELECT id FROM einheit)
  ), kandidat AS (
    SELECT p.id, p.titel, p.reihenfolge, p.org_unit_id AS unit_id FROM org_position p
    WHERE p.mandant_id = m AND p.aktiv AND p.typ = 'linie' AND NOT p.ist_sammelrang AND NOT p.ist_geplant
    UNION
    SELECT p.id, p.titel, p.reihenfolge, we.org_unit_id FROM org_position p
    JOIN org_position_weitere_einheit we ON we.position_id = p.id
    WHERE p.mandant_id = m AND p.aktiv AND p.typ = 'linie' AND NOT p.ist_sammelrang AND NOT p.ist_geplant
  ), treffer AS (
    SELECT DISTINCT b.id, b.name, (k.titel ~* 'stellv') AS stellv, k.reihenfolge
    FROM kandidat k
    JOIN org_position_besetzung pb ON pb.position_id = k.id
      AND pb.gueltig_ab <= CURRENT_DATE AND (pb.gueltig_bis IS NULL OR pb.gueltig_bis >= CURRENT_DATE)
    JOIN benutzer b ON b.id = pb.benutzer_id AND b.aktiv
    WHERE (p_art = 'einrichtungsleitung' AND k.titel ~* 'einrichtungsleitung' AND k.unit_id IN (SELECT id FROM einheit))
       OR (p_art = 'bereichsleitung' AND k.titel ~* 'bereichsleitung' AND k.unit_id IN (SELECT id FROM oben))
  )
  SELECT array_agg(t.id ORDER BY t.reihenfolge NULLS LAST, t.name)
  FROM treffer t
  WHERE NOT t.stellv OR NOT EXISTS (SELECT 1 FROM treffer x WHERE NOT x.stellv)
$$;

-- Wer eine Aufgabe bekommt, in Reihenfolge der gewaehlten Rollen, ohne
-- Doppelte. Rueckfall (Konzept "Was passiert, wenn"): keine Bezugsbetreuung
-- -> Einrichtungsleitung; keine Einrichtungsleitung -> Bereichsleitung.
-- "team" heisst: niemand, die Aufgabe steht unter "Im Team".
CREATE FUNCTION aufgabe_regel_empfaenger(m uuid, p_rollen text[], p_person uuid, p_klient uuid, p_standort uuid)
RETURNS TABLE (benutzer_id uuid, herkunft text)
LANGUAGE plpgsql STABLE
SET search_path = public
AS $$
DECLARE
  v_rolle text;
  v_ids uuid[];
  v_herkunft text;
  v_alle uuid[] := '{}';
  v_herkuenfte text[] := '{}';
  v_id uuid;
BEGIN
  FOREACH v_rolle IN ARRAY p_rollen LOOP
    v_ids := NULL;
    v_herkunft := v_rolle;
    IF v_rolle = 'bezugsbetreuung' AND p_klient IS NOT NULL THEN
      SELECT ARRAY[b.id] INTO v_ids
      FROM klient_stammdaten st JOIN benutzer b ON b.id = st.bezugsbetreuer_id AND b.aktiv
      WHERE st.mandant_id = m AND st.klient_id = p_klient;
    ELSIF v_rolle = 'person' AND p_person IS NOT NULL THEN
      SELECT ARRAY[b.id] INTO v_ids FROM benutzer b WHERE b.id = p_person AND b.mandant_id = m AND b.aktiv;
    ELSIF v_rolle IN ('einrichtungsleitung', 'bereichsleitung') THEN
      v_ids := aufgabe_leitung(m, p_standort, v_rolle);
    END IF;

    IF coalesce(cardinality(v_ids), 0) = 0 AND v_rolle IN ('bezugsbetreuung', 'person') THEN
      v_ids := aufgabe_leitung(m, p_standort, 'einrichtungsleitung');
      v_herkunft := 'einrichtungsleitung';
    END IF;
    IF coalesce(cardinality(v_ids), 0) = 0 AND v_rolle IN ('bezugsbetreuung', 'person', 'einrichtungsleitung') THEN
      v_ids := aufgabe_leitung(m, p_standort, 'bereichsleitung');
      v_herkunft := 'bereichsleitung';
    END IF;

    IF v_ids IS NOT NULL THEN
      FOREACH v_id IN ARRAY v_ids LOOP
        IF NOT v_id = ANY(v_alle) THEN
          v_alle := v_alle || v_id;
          v_herkuenfte := v_herkuenfte || v_herkunft;
        END IF;
      END LOOP;
    END IF;
  END LOOP;
  RETURN QUERY SELECT u.id, u.h FROM unnest(v_alle, v_herkuenfte) AS u(id, h);
END;
$$;

-- --- Lauf je Traeger -------------------------------------------------------------
CREATE FUNCTION aufgabe_regeln_mandant(m uuid)
RETURNS bigint
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  rg aufgabe_regel%ROWTYPE;
  f record;
  e record;
  v_standorte uuid[];
  v_alt aufgabe_regel_fall%ROWTYPE;
  v_fall uuid;
  v_aufgabe uuid;
  v_faellig date;
  v_schluessel text[];
  v_empf uuid[];
  v_herk text[];
  v_anzahl integer;
  i integer;
  v_zaehler bigint := 0;
BEGIN
  FOR rg IN SELECT * FROM aufgabe_regel r WHERE r.mandant_id = m AND r.aktiv ORDER BY r.erstellt_am LOOP
    v_standorte := CASE WHEN rg.alle_standorte THEN NULL
                        ELSE ARRAY(SELECT rs.standort_id FROM aufgabe_regel_standort rs WHERE rs.regel_id = rg.id) END;
    v_schluessel := '{}';

    FOR f IN
      SELECT * FROM aufgabe_regel_kandidaten(m, rg.ausloeser, rg.abstand_wert, rg.abstand_einheit, rg.richtung, v_standorte)
    LOOP
      v_schluessel := v_schluessel || f.fall_schluessel;

      SELECT * INTO v_alt FROM aufgabe_regel_fall rf WHERE rf.regel_id = rg.id AND rf.fall_schluessel = f.fall_schluessel;
      IF FOUND THEN
        -- Stichtag verschoben (Auszug spaeter): die Frist offener Aufgaben
        -- wandert mit, eine neue Aufgabe entsteht nicht.
        IF v_alt.stichtag <> f.stichtag THEN
          UPDATE aufgabe_regel_fall SET stichtag = f.stichtag WHERE id = v_alt.id;
          IF rg.faellig_bezug = 'stichtag' THEN
            UPDATE aufgabe SET faellig_am = f.stichtag - rg.faellig_tage
            WHERE regel_fall_id = v_alt.id AND erledigt_am IS NULL;
          END IF;
        END IF;
        CONTINUE;
      END IF;

      CONTINUE WHEN NOT aufgabe_regel_entsteht_jetzt(f.ausloese, f.stichtag, rg.aktiv_seit::date, rg.nachholen, rg.richtung);

      v_fall := NULL;
      INSERT INTO aufgabe_regel_fall (mandant_id, regel_id, fall_schluessel, klient_id, standort_id, stichtag)
      VALUES (m, rg.id, f.fall_schluessel, f.klient_id, f.standort_id, f.stichtag)
      ON CONFLICT (regel_id, fall_schluessel) DO NOTHING
      RETURNING id INTO v_fall;
      CONTINUE WHEN v_fall IS NULL;

      v_faellig := CASE rg.faellig_bezug WHEN 'stichtag' THEN f.stichtag - rg.faellig_tage
                                         ELSE CURRENT_DATE + rg.faellig_tage END;
      SELECT array_agg(x.benutzer_id), array_agg(x.herkunft) INTO v_empf, v_herk
      FROM aufgabe_regel_empfaenger(m, rg.empfaenger, rg.empfaenger_benutzer_id, f.klient_id, f.standort_id) x;

      v_anzahl := CASE WHEN rg.je_person AND coalesce(cardinality(v_empf), 0) > 1 THEN cardinality(v_empf) ELSE 1 END;
      FOR i IN 1..v_anzahl LOOP
        INSERT INTO aufgabe (mandant_id, titel, beschreibung, prioritaet, faellig_am, klient_id, standort_id,
                             erstellt_von, regel_id, regel_fall_id)
        VALUES (m, rg.titel, rg.beschreibung, rg.prioritaet, v_faellig, f.klient_id,
                CASE WHEN f.klient_id IS NULL THEN f.standort_id END, NULL, rg.id, v_fall)
        RETURNING id INTO v_aufgabe;

        IF v_anzahl > 1 THEN
          INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id, herkunft)
          VALUES (m, v_aufgabe, v_empf[i], v_herk[i]);
        ELSIF v_empf IS NOT NULL THEN
          INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id, herkunft)
          SELECT m, v_aufgabe, u.id, u.h FROM unnest(v_empf, v_herk) AS u(id, h);
        END IF;

        INSERT INTO aufgabe_schritt (mandant_id, aufgabe_id, position, text)
        SELECT m, v_aufgabe, s.nr, s.schritt FROM unnest(rg.schritte) WITH ORDINALITY AS s(schritt, nr);
        v_zaehler := v_zaehler + 1;
      END LOOP;
    END LOOP;

    -- Fall gibt es nicht mehr (Auszug zurueckgenommen, Kostenuebernahme
    -- verlaengert, Person archiviert): offene Aufgaben entfallen von selbst.
    UPDATE aufgabe a SET entfallen_am = now(), erledigt_am = now()
    FROM aufgabe_regel_fall rf
    WHERE a.regel_fall_id = rf.id AND rf.regel_id = rg.id AND a.erledigt_am IS NULL
      AND NOT (rf.fall_schluessel = ANY(v_schluessel));

    -- Die Aufgabe gehoert der Rolle: neue Bezugsbetreuung oder neue Leitung
    -- bekommt offene gemeinsame Aufgaben, die alte Person verliert sie.
    IF NOT rg.je_person THEN
      FOR e IN
        SELECT a.id, rf.klient_id, rf.standort_id
        FROM aufgabe a JOIN aufgabe_regel_fall rf ON rf.id = a.regel_fall_id
        WHERE rf.regel_id = rg.id AND a.erledigt_am IS NULL
      LOOP
        SELECT array_agg(x.benutzer_id), array_agg(x.herkunft) INTO v_empf, v_herk
        FROM aufgabe_regel_empfaenger(m, rg.empfaenger, rg.empfaenger_benutzer_id, e.klient_id, e.standort_id) x;
        DELETE FROM aufgabe_zustaendig az
        WHERE az.aufgabe_id = e.id AND az.herkunft IS NOT NULL AND NOT (az.benutzer_id = ANY(coalesce(v_empf, '{}')));
        IF v_empf IS NOT NULL THEN
          INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id, herkunft)
          SELECT m, e.id, u.id, u.h FROM unnest(v_empf, v_herk) AS u(id, h)
          ON CONFLICT (aufgabe_id, benutzer_id) DO NOTHING;
        END IF;
      END LOOP;
    END IF;
  END LOOP;
  RETURN v_zaehler;
END;
$$;
-- Nur ueber die zwei Wege unten aufrufbar: sonst koennte die App mit einer
-- beliebigen mandant_id einen fremden Traeger anstossen.
REVOKE ALL ON FUNCTION aufgabe_regeln_mandant(uuid) FROM PUBLIC;

-- Stuendlicher Lauf fuer alle Traeger, wie die bestehenden Erinnerungen.
CREATE FUNCTION aufgabe_regeln_anwenden()
RETURNS TABLE (mandant_id uuid, aufgaben bigint)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  m uuid;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('aufgabe_regeln_anwenden', 0)) THEN
    RETURN;
  END IF;
  FOR m IN SELECT id FROM mandant ORDER BY id LOOP
    mandant_id := m;
    aufgaben := aufgabe_regeln_mandant(m);
    RETURN NEXT;
  END LOOP;
END;
$$;

-- Sofort nach dem Speichern (Auszug geplant, Regel eingeschaltet): nur der
-- eigene Traeger, aus dem gesetzten Kontext -- die App kann damit keinen
-- fremden Traeger anstossen.
CREATE FUNCTION aufgabe_regeln_eigener_mandant()
RETURNS bigint
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  m uuid := current_setting('app.mandant_id', true)::uuid;
BEGIN
  IF m IS NULL THEN
    RETURN 0;
  END IF;
  -- Derselbe Schluessel wie der stuendliche Lauf: nie beide gleichzeitig.
  PERFORM pg_advisory_xact_lock(hashtextextended('aufgabe_regeln_anwenden', 0));
  RETURN aufgabe_regeln_mandant(m);
END;
$$;
REVOKE ALL ON FUNCTION aufgabe_regeln_anwenden() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION aufgabe_regeln_anwenden() TO zimmerakte_app;
REVOKE ALL ON FUNCTION aufgabe_regeln_eigener_mandant() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION aufgabe_regeln_eigener_mandant() TO zimmerakte_app;
