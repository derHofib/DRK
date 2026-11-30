-- Arbeitszeiterfassung der Mitarbeitenden (Konzept zeiterfassung/konzept-zeiterfassung.md,
-- Stufe 1 und 2, Freigabe Dennis 30.11.2026).
--
-- Warum ueberhaupt: Seit BAG 13.09.2022 (1 ABR 22/21, gestuetzt auf EuGH C-55/18)
-- muss jeder Arbeitgeber Beginn, Ende und Dauer der taeglichen Arbeitszeit
-- objektiv, verlaesslich und zugaenglich erfassen. Der Referentenentwurf zum
-- ArbZG (BMAS, Juni 2026, Stand 30.11.2026 nicht beschlossen) verlangt das
-- elektronisch und am Tag der Arbeit. Die Tabellen hier erfuellen beides.
--
-- NICHT dasselbe wie stundenbuchung (0072): das ist der Leistungsnachweis je
-- Klient:in gegenueber dem Amt. Arbeitszeit ist alles, was die Person fuer den
-- Traeger arbeitet, einschliesslich Bereitschaft, Uebergabe und Doku.
--
-- ---------------------------------------------------------------------------
-- Manipulationsschutz -- warum die Tabelle so ungewoehnlich aussieht
-- ---------------------------------------------------------------------------
-- 1. arbeitszeit_eintrag ist reines INSERT. Die App-Rolle hat weder UPDATE noch
--    DELETE, auch keine einzelne Spalte (anders als die Storno-Spalten der
--    Stundenbuchung). Ein laufender Abschnitt wird beendet, indem eine NEUE
--    Zeile mit Ende ihn ersetzt (ersetzt_id). Eine Korrektur ist dasselbe mit
--    Quelle 'korrektur' und Pflichtgrund. Entfernen ist eine ersetzende Zeile
--    mit entfernt = true. Gueltig ist, was von keiner anderen Zeile ersetzt wird.
-- 2. ersetzt_id ist UNIQUE: jede Zeile hat hoechstens einen Nachfolger. Zwei
--    gleichzeitige Korrekturen desselben Abschnitts koennen so keine Gabelung
--    erzeugen; die zweite scheitert am Index (Service: 409).
-- 3. erfasst_am setzt der Trigger auf now() -- egal, was die Anwendung
--    mitschickt. Wann etwas EINGETRAGEN wurde, kann damit niemand ausser einem
--    Datenbank-Superuser beeinflussen.
-- 4. Pruefkette: jede Zeile traegt den SHA-256 ihres Inhalts zusammen mit dem
--    Hash der vorherigen Zeile DERSELBEN Person (laufnummer-Reihenfolge, per
--    Advisory-Lock serialisiert). Wer mit Superuser-Rechten eine Zeile aendert
--    oder loescht, bricht die Kette; arbeitszeit_pruefkette() findet die Stelle.
--    Das verhindert Manipulation nicht, macht sie aber nachweisbar -- mehr geht
--    gegen jemanden mit vollem Datenbankzugriff nicht.
--
-- Zeitpunkte statt "Datum + Minuten" (anders als 0072): Ruhezeit, Pausen und
-- Nachtarbeit haengen an der Uhrzeit, und Nachtdienste gehen ueber Mitternacht
-- und durch die Zeitumstellung. timestamptz rechnet beides richtig.

CREATE TABLE dienstart (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id            uuid NOT NULL REFERENCES mandant(id),
  name                  text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  -- Nachtdienst mit Bereitschaft: von/bis schalten beim Stempeln automatisch
  -- um (Arbeit -> Bereitschaft -> Arbeit). Beide oder keins.
  bereitschaft_von      time,
  bereitschaft_bis      time,
  -- Rufbereitschaft ist Ruhezeit, nur Einsaetze sind Arbeitszeit -- ausser
  -- die Vorgaben schraenken die Freizeit so stark ein (Reaktionszeit wenige
  -- Minuten), dass sie nach EuGH C-344/19 Arbeitszeit ist. Das entscheidet der
  -- Traeger je Dienstart bewusst; Voreinstellung ist die Regel, nicht die Ausnahme.
  rufbereitschaft_ist_arbeitszeit boolean NOT NULL DEFAULT false,
  reihenfolge           integer NOT NULL DEFAULT 0,
  aktiv                 boolean NOT NULL DEFAULT true,
  erstellt_am           timestamptz NOT NULL DEFAULT now(),
  CHECK ((bereitschaft_von IS NULL) = (bereitschaft_bis IS NULL)),
  UNIQUE (id, mandant_id)
);
CREATE UNIQUE INDEX dienstart_name_eindeutig ON dienstart (mandant_id, lower(btrim(name)));
ALTER TABLE dienstart ENABLE ROW LEVEL SECURITY;
ALTER TABLE dienstart FORCE ROW LEVEL SECURITY;
CREATE POLICY dienstart_isolation ON dienstart
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid
         AND NULLIF(current_setting('app.benutzer_id', true), '') IS NOT NULL);
-- Eine Dienstart ist eine Auswahlliste wie termin_typ: umbenennen und
-- ausblenden ja, loeschen nein (alte Eintraege zeigen auf sie).
REVOKE DELETE ON dienstart FROM zimmerakte_app;
REVOKE UPDATE ON dienstart FROM zimmerakte_app;
GRANT UPDATE (name, bereitschaft_von, bereitschaft_bis, rufbereitschaft_ist_arbeitszeit, reihenfolge, aktiv)
  ON dienstart TO zimmerakte_app;

-- Regelwerk in Fassungen: Tarif, Betriebsvereinbarung, Erfassungsregeln.
-- Eine Fassung wird nie geaendert; wer etwas aendert, legt eine neue mit
-- "gilt ab" an. Alte Monate rechnen mit der damals gueltigen Fassung -- sonst
-- veraendert eine Tarifaenderung im Maerz rueckwirkend den Januar, der laengst
-- abgerechnet ist. Bei mehreren Fassungen mit demselben gilt_ab gewinnt die
-- zuletzt angelegte (Korrektur eines Tippfehlers ohne UPDATE).
-- werte: geprueft per zod (packages/shared, ARBEITSZEIT_REGELWERK_*), nicht
-- hier -- die Struktur waechst mit den Tarifen, ein CHECK je Feld waere eine
-- Migration je neuer Tarifregel.
CREATE TABLE arbeitszeit_regelwerk (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id    uuid NOT NULL REFERENCES mandant(id),
  gilt_ab       date NOT NULL,
  werte         jsonb NOT NULL CHECK (jsonb_typeof(werte) = 'object'),
  notiz         text CHECK (notiz IS NULL OR length(notiz) <= 1000),
  erstellt_von  uuid NOT NULL,
  erstellt_am   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (erstellt_von, mandant_id) REFERENCES benutzer (id, mandant_id)
);
CREATE INDEX arbeitszeit_regelwerk_gilt_idx ON arbeitszeit_regelwerk (mandant_id, gilt_ab DESC, erstellt_am DESC);
ALTER TABLE arbeitszeit_regelwerk ENABLE ROW LEVEL SECURITY;
ALTER TABLE arbeitszeit_regelwerk FORCE ROW LEVEL SECURITY;
CREATE POLICY arbeitszeit_regelwerk_isolation ON arbeitszeit_regelwerk
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid
         AND NULLIF(current_setting('app.benutzer_id', true), '') IS NOT NULL);
REVOKE UPDATE, DELETE ON arbeitszeit_regelwerk FROM zimmerakte_app;

-- Vertragsdaten je Person in Fassungen (gilt_ab), aus demselben Grund. Nur was
-- die Arbeitszeitrechnung braucht -- kein Gehalt, keine Steuerklasse, das
-- bleibt im Lohnprogramm.
-- jugendlich: JArbSchG (unter 18) -- strengere Grenzen. Bewusst KEIN Feld fuer
-- Mutterschutz: das waere ein Gesundheitsdatum (Art. 9 DSGVO) in einer Tabelle,
-- die die Teamleitung liest. Kommt, wenn ueberhaupt, mit eigenem Recht.
CREATE TABLE mitarbeiter_vertrag (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id       uuid NOT NULL REFERENCES mandant(id),
  benutzer_id      uuid NOT NULL,
  gilt_ab          date NOT NULL,
  -- NULL = Ende der Erfassung (Austritt): ab hier kein Soll mehr.
  wochenminuten    integer CHECK (wochenminuten IS NULL OR wochenminuten BETWEEN 0 AND 3600),
  personalnummer   text CHECK (personalnummer IS NULL OR personalnummer ~ '^[0-9A-Za-z-]{1,20}$'),
  minijob          boolean NOT NULL DEFAULT false,
  jugendlich       boolean NOT NULL DEFAULT false,
  -- Startwert des Arbeitszeitkontos aus der Zeit vor hecaso (Uebertrag).
  konto_uebertrag_minuten integer NOT NULL DEFAULT 0 CHECK (konto_uebertrag_minuten BETWEEN -60000 AND 60000),
  erstellt_von     uuid NOT NULL,
  erstellt_am      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (benutzer_id, mandant_id) REFERENCES benutzer (id, mandant_id),
  FOREIGN KEY (erstellt_von, mandant_id) REFERENCES benutzer (id, mandant_id)
);
CREATE INDEX mitarbeiter_vertrag_benutzer_idx ON mitarbeiter_vertrag (benutzer_id, gilt_ab DESC, erstellt_am DESC);
ALTER TABLE mitarbeiter_vertrag ENABLE ROW LEVEL SECURITY;
ALTER TABLE mitarbeiter_vertrag FORCE ROW LEVEL SECURITY;
CREATE POLICY mitarbeiter_vertrag_isolation ON mitarbeiter_vertrag
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid
         AND NULLIF(current_setting('app.benutzer_id', true), '') IS NOT NULL);
REVOKE UPDATE, DELETE ON mitarbeiter_vertrag FROM zimmerakte_app;

CREATE TABLE arbeitszeit_eintrag (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id               uuid NOT NULL REFERENCES mandant(id),
  laufnummer               bigint GENERATED ALWAYS AS IDENTITY,
  benutzer_id              uuid NOT NULL,
  -- Klammer um die Abschnitte eines Dienstes (Fruehdienst, Nachtdienst ...).
  -- Kein eigener Tabelleneintrag: ein Dienst IST die Menge seiner Abschnitte.
  dienst_id                uuid NOT NULL,
  zeitart                  text NOT NULL CHECK (zeitart IN (
                             'arbeit', 'pause', 'bereitschaft', 'bereitschaft_einsatz', 'rufbereitschaft', 'ruf_einsatz')),
  beginn                   timestamptz NOT NULL,
  ende                     timestamptz,
  dienstart_id             uuid,
  standort_id              uuid,
  -- automatik: beim Beenden eines Abschnitts aus der Dienstart abgeleitet
  -- (Nachtdienst: 23-6 Uhr wird Bereitschaft). Eigene Zeile, damit sichtbar
  -- bleibt, dass das niemand von Hand eingetragen hat.
  quelle                   text NOT NULL CHECK (quelle IN ('live', 'offline', 'automatik', 'nachtrag', 'korrektur')),
  grund                    text CHECK (grund IS NULL OR length(grund) BETWEEN 1 AND 1000),
  -- Offline erfasst: Uhrzeit des Geraets. Der Zeitpunkt der Uebertragung steht
  -- in erfasst_am; weichen beide stark ab, zeigt die Oberflaeche es an.
  geraetezeit              timestamptz,
  ersetzt_id               uuid UNIQUE REFERENCES arbeitszeit_eintrag(id),
  entfernt                 boolean NOT NULL DEFAULT false,
  erfasst_von              uuid NOT NULL,
  erfasst_am               timestamptz NOT NULL DEFAULT now(),
  idempotenz_schluessel    uuid,
  vorgaenger_hash          text,
  hash                     text NOT NULL DEFAULT '',

  CHECK (ende IS NULL OR ende > beginn),
  -- Ein Abschnitt ueber mehr als 24 Stunden ist ein Tippfehler, kein Dienst.
  CHECK (ende IS NULL OR ende - beginn <= interval '24 hours'),
  -- Nachtrag und Korrektur brauchen immer einen Grund (Referentenentwurf:
  -- nachtraegliche Aenderungen muessen erkennbar und begruendet sein).
  CHECK (quelle IN ('live', 'offline', 'automatik') OR grund IS NOT NULL),
  CHECK (NOT entfernt OR ersetzt_id IS NOT NULL),
  FOREIGN KEY (benutzer_id, mandant_id) REFERENCES benutzer (id, mandant_id),
  FOREIGN KEY (erfasst_von, mandant_id) REFERENCES benutzer (id, mandant_id),
  FOREIGN KEY (dienstart_id, mandant_id) REFERENCES dienstart (id, mandant_id),
  FOREIGN KEY (standort_id, mandant_id) REFERENCES standort (id, mandant_id)
);
CREATE INDEX arbeitszeit_eintrag_person_beginn_idx ON arbeitszeit_eintrag (benutzer_id, beginn);
CREATE INDEX arbeitszeit_eintrag_dienst_idx ON arbeitszeit_eintrag (dienst_id);
CREATE INDEX arbeitszeit_eintrag_kette_idx ON arbeitszeit_eintrag (benutzer_id, laufnummer DESC);
CREATE UNIQUE INDEX arbeitszeit_eintrag_idempotenz ON arbeitszeit_eintrag (mandant_id, idempotenz_schluessel)
  WHERE idempotenz_schluessel IS NOT NULL;

ALTER TABLE arbeitszeit_eintrag ENABLE ROW LEVEL SECURITY;
ALTER TABLE arbeitszeit_eintrag FORCE ROW LEVEL SECURITY;
-- Klient-Sitzungen haben keinen app.benutzer_id-Kontext und sehen nie etwas.
-- Wer INNERHALB des Traegers wessen Zeiten sieht (eigene / Team), prueft der
-- Service mit den Rechten arbeitszeit.* -- wie bei allen anderen Fachtabellen.
CREATE POLICY arbeitszeit_eintrag_isolation ON arbeitszeit_eintrag
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid
         AND NULLIF(current_setting('app.benutzer_id', true), '') IS NOT NULL);

REVOKE UPDATE, DELETE, TRUNCATE ON arbeitszeit_eintrag FROM zimmerakte_app;

-- Kanonischer Inhalt einer Zeile fuer die Pruefkette. Zeitpunkte als
-- UTC-Epoche in Mikrosekunden: unabhaengig von Zeitzone und Textformat der
-- Sitzung, sonst wuerde dieselbe Zeile je nach Einstellung anders gehasht.
CREATE FUNCTION arbeitszeit_eintrag_inhalt(e arbeitszeit_eintrag) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT concat_ws('|',
    e.id, e.mandant_id, e.benutzer_id, e.dienst_id, e.zeitart,
    (extract(epoch FROM e.beginn) * 1000000)::bigint,
    COALESCE(((extract(epoch FROM e.ende) * 1000000)::bigint)::text, '-'),
    COALESCE(e.dienstart_id::text, '-'), COALESCE(e.standort_id::text, '-'),
    e.quelle, COALESCE(e.grund, '-'),
    COALESCE(((extract(epoch FROM e.geraetezeit) * 1000000)::bigint)::text, '-'),
    COALESCE(e.ersetzt_id::text, '-'), e.entfernt::text, e.erfasst_von,
    (extract(epoch FROM e.erfasst_am) * 1000000)::bigint)
$$;

CREATE FUNCTION arbeitszeit_eintrag_vor_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_vorgaenger text;
  v_ersetzt arbeitszeit_eintrag;
BEGIN
  -- Serverzeit, nicht die der Anwendung (siehe Kopf, Punkt 3).
  NEW.erfasst_am := now();

  IF NEW.ersetzt_id IS NOT NULL THEN
    SELECT * INTO v_ersetzt FROM arbeitszeit_eintrag WHERE id = NEW.ersetzt_id;
    -- Nur innerhalb derselben Person und desselben Dienstes ersetzen: sonst
    -- koennte eine Korrektur still die Zeit einer anderen Person "uebernehmen".
    IF v_ersetzt.id IS NULL OR v_ersetzt.benutzer_id <> NEW.benutzer_id OR v_ersetzt.dienst_id <> NEW.dienst_id THEN
      RAISE EXCEPTION 'arbeitszeit_eintrag: ersetzt nur Abschnitte derselben Person und desselben Dienstes'
        USING ERRCODE = 'ZA005';
    END IF;
    IF v_ersetzt.entfernt THEN
      RAISE EXCEPTION 'arbeitszeit_eintrag: ein entfernter Abschnitt kann nicht mehr ersetzt werden'
        USING ERRCODE = 'ZA005';
    END IF;
  END IF;

  -- Kette je Person serialisieren: zwei gleichzeitige Eintraege derselben
  -- Person duerfen nicht beide denselben Vorgaenger sehen.
  PERFORM pg_advisory_xact_lock(hashtextextended('arbeitszeit:' || NEW.benutzer_id::text, 0));
  SELECT hash INTO v_vorgaenger FROM arbeitszeit_eintrag
   WHERE benutzer_id = NEW.benutzer_id ORDER BY laufnummer DESC LIMIT 1;
  NEW.vorgaenger_hash := v_vorgaenger;
  NEW.hash := encode(sha256(convert_to(COALESCE(v_vorgaenger, '') || '#' || arbeitszeit_eintrag_inhalt(NEW), 'UTF8')), 'hex');
  RETURN NEW;
END;
$$;

CREATE TRIGGER arbeitszeit_eintrag_vor_insert
  BEFORE INSERT ON arbeitszeit_eintrag
  FOR EACH ROW EXECUTE FUNCTION arbeitszeit_eintrag_vor_insert();

-- Prueft die Kette einer Person. Liefert die erste Zeile, an der Inhalt oder
-- Verkettung nicht stimmen, sonst nichts. Laeuft mit den Rechten der
-- aufrufenden Rolle (kein SECURITY DEFINER): RLS gilt, die Anwendung kann
-- damit nur Ketten des eigenen Traegers pruefen.
CREATE FUNCTION arbeitszeit_pruefkette(p_benutzer uuid)
RETURNS TABLE (eintrag_id uuid, laufnummer bigint, fehler text)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  r arbeitszeit_eintrag;
  v_vorher text := NULL;
  v_erste boolean := true;
BEGIN
  FOR r IN SELECT * FROM arbeitszeit_eintrag e WHERE e.benutzer_id = p_benutzer ORDER BY e.laufnummer LOOP
    -- Die erste noch vorhandene Zeile darf einen Vorgaenger haben, den es
    -- nicht mehr gibt (Loeschfrist raeumt vorne ab).
    IF NOT v_erste AND r.vorgaenger_hash IS DISTINCT FROM v_vorher THEN
      eintrag_id := r.id; laufnummer := r.laufnummer; fehler := 'verkettung'; RETURN NEXT; RETURN;
    END IF;
    IF r.hash <> encode(sha256(convert_to(COALESCE(r.vorgaenger_hash, '') || '#' || arbeitszeit_eintrag_inhalt(r), 'UTF8')), 'hex') THEN
      eintrag_id := r.id; laufnummer := r.laufnummer; fehler := 'inhalt'; RETURN NEXT; RETURN;
    END IF;
    v_vorher := r.hash;
    v_erste := false;
  END LOOP;
END;
$$;

-- Monatsabschluss: Person bestaetigt, Leitung zeichnet ab oder gibt zurueck.
-- Nur INSERT; der aktuelle Stand ist die juengste Zeile je Person und Monat.
-- stand_laufnummer haelt fest, bis zu welchem Eintrag der Person bestaetigt
-- wurde: aendert sich danach etwas im Monat, ist die Bestaetigung ueberholt
-- (abgeleitet im Service, CLAUDE.md Regel 4 -- kein Statusfeld, das man
-- nachziehen muesste).
CREATE TABLE arbeitszeit_monat (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id        uuid NOT NULL REFERENCES mandant(id),
  benutzer_id       uuid NOT NULL,
  monat             date NOT NULL CHECK (extract(day FROM monat) = 1),
  schritt           text NOT NULL CHECK (schritt IN ('bestaetigt', 'abgezeichnet', 'zurueckgegeben')),
  stand_laufnummer  bigint,
  summen            jsonb NOT NULL DEFAULT '{}'::jsonb,
  regelwerk_id      uuid REFERENCES arbeitszeit_regelwerk(id),
  notiz             text CHECK (notiz IS NULL OR length(notiz) BETWEEN 1 AND 1000),
  von               uuid NOT NULL,
  am                timestamptz NOT NULL DEFAULT now(),
  CHECK (schritt <> 'zurueckgegeben' OR notiz IS NOT NULL),
  FOREIGN KEY (benutzer_id, mandant_id) REFERENCES benutzer (id, mandant_id),
  FOREIGN KEY (von, mandant_id) REFERENCES benutzer (id, mandant_id)
);
CREATE INDEX arbeitszeit_monat_idx ON arbeitszeit_monat (benutzer_id, monat, am DESC);
ALTER TABLE arbeitszeit_monat ENABLE ROW LEVEL SECURITY;
ALTER TABLE arbeitszeit_monat FORCE ROW LEVEL SECURITY;
CREATE POLICY arbeitszeit_monat_isolation ON arbeitszeit_monat
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid
         AND NULLIF(current_setting('app.benutzer_id', true), '') IS NOT NULL);
REVOKE UPDATE, DELETE ON arbeitszeit_monat FROM zimmerakte_app;

-- Begruendung zu einem Hinweis (z. B. "Klient ins Krankenhaus begleitet").
-- Der Hinweis selbst wird nie gespeichert, sondern aus den Zeiten berechnet --
-- deshalb kann ihn auch niemand loeschen. Nur die Begruendung ist eine Zeile.
CREATE TABLE arbeitszeit_begruendung (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id   uuid NOT NULL REFERENCES mandant(id),
  benutzer_id  uuid NOT NULL,
  dienst_id    uuid NOT NULL,
  regel        text NOT NULL CHECK (regel ~ '^[a-z0-9_]{1,40}$'),
  text         text NOT NULL CHECK (length(btrim(text)) BETWEEN 1 AND 1000),
  von          uuid NOT NULL,
  am           timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (benutzer_id, mandant_id) REFERENCES benutzer (id, mandant_id),
  FOREIGN KEY (von, mandant_id) REFERENCES benutzer (id, mandant_id)
);
CREATE INDEX arbeitszeit_begruendung_idx ON arbeitszeit_begruendung (benutzer_id, dienst_id);
ALTER TABLE arbeitszeit_begruendung ENABLE ROW LEVEL SECURITY;
ALTER TABLE arbeitszeit_begruendung FORCE ROW LEVEL SECURITY;
CREATE POLICY arbeitszeit_begruendung_isolation ON arbeitszeit_begruendung
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid
         AND NULLIF(current_setting('app.benutzer_id', true), '') IS NOT NULL);
REVOKE UPDATE, DELETE ON arbeitszeit_begruendung FROM zimmerakte_app;

-- Lohnexport-Einstellungen je Traeger (eine Zeile, aenderbar: Berater- und
-- Mandantennummer sind keine Regeln, sondern Adressen).
CREATE TABLE arbeitszeit_einstellung (
  mandant_id         uuid PRIMARY KEY REFERENCES mandant(id),
  beraternummer      text CHECK (beraternummer IS NULL OR beraternummer ~ '^[0-9]{4,7}$'),
  mandantennummer    text CHECK (mandantennummer IS NULL OR mandantennummer ~ '^[0-9]{1,5}$'),
  geaendert_von      uuid,
  geaendert_am       timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE arbeitszeit_einstellung ENABLE ROW LEVEL SECURITY;
ALTER TABLE arbeitszeit_einstellung FORCE ROW LEVEL SECURITY;
CREATE POLICY arbeitszeit_einstellung_isolation ON arbeitszeit_einstellung
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid
         AND NULLIF(current_setting('app.benutzer_id', true), '') IS NOT NULL);
REVOKE DELETE ON arbeitszeit_einstellung FROM zimmerakte_app;

-- Protokoll der Lohnexporte: wer wann welchen Monat in welchem Format geholt
-- hat, mit Hash der Datei. Beweist spaeter, was das Lohnbuero bekommen hat.
CREATE TABLE arbeitszeit_lohnexport (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id    uuid NOT NULL REFERENCES mandant(id),
  monat         date NOT NULL CHECK (extract(day FROM monat) = 1),
  format        text NOT NULL CHECK (format IN ('lodas', 'csv')),
  personen      integer NOT NULL,
  datei_hash    text NOT NULL,
  von           uuid NOT NULL,
  am            timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (von, mandant_id) REFERENCES benutzer (id, mandant_id)
);
ALTER TABLE arbeitszeit_lohnexport ENABLE ROW LEVEL SECURITY;
ALTER TABLE arbeitszeit_lohnexport FORCE ROW LEVEL SECURITY;
CREATE POLICY arbeitszeit_lohnexport_isolation ON arbeitszeit_lohnexport
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid
         AND NULLIF(current_setting('app.benutzer_id', true), '') IS NOT NULL);
REVOKE UPDATE, DELETE ON arbeitszeit_lohnexport FROM zimmerakte_app;

-- Neue Rechte (registry.ts) sind ohne Zeile ein impliziter Deny. Damit die
-- Erfassung am Tag des Ausrollens fuer alle funktioniert:
--  - erfassen: wer Tagesberichte anlegen darf (alle, die im Dienst arbeiten),
--  - team-sehen, korrigieren, abzeichnen: wer Kassenbuch-Stornos entscheidet
--    (Leitungsebene, gleicher Scope -- wie 0072),
--  - regelwerk, vertrag, lohnexport: wer die Datenschutz-Einstellungen des
--    Traegers bearbeitet (Traegerebene).
-- Der Traeger kann das danach in der Matrix frei aendern.
INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt)
SELECT r.mandant_id, r.account_typ_id, 'arbeitszeit', neu.aktion, r.scope, r.erlaubt
FROM account_typ_recht r
JOIN LATERAL (
  SELECT 'erfassen' AS aktion WHERE r.modul = 'tagesberichte' AND r.aktion = 'anlegen'
  UNION ALL SELECT 'team-sehen' WHERE r.modul = 'kassenbuch' AND r.aktion = 'storno-entscheiden'
  UNION ALL SELECT 'korrigieren' WHERE r.modul = 'kassenbuch' AND r.aktion = 'storno-entscheiden'
  UNION ALL SELECT 'abzeichnen' WHERE r.modul = 'kassenbuch' AND r.aktion = 'storno-entscheiden'
  UNION ALL SELECT 'regelwerk' WHERE r.modul = 'mandanten' AND r.aktion = 'datenschutz-bearbeiten'
  UNION ALL SELECT 'vertrag' WHERE r.modul = 'mandanten' AND r.aktion = 'datenschutz-bearbeiten'
  UNION ALL SELECT 'lohnexport' WHERE r.modul = 'mandanten' AND r.aktion = 'datenschutz-bearbeiten'
) neu ON true
ON CONFLICT (account_typ_id, modul, aktion) DO NOTHING;

-- Drei Dienstarten zum Start, damit niemand vor einer leeren Liste steht.
-- Uhrzeiten der Bereitschaft sind Beispiele und frei aenderbar.
INSERT INTO dienstart (mandant_id, name, bereitschaft_von, bereitschaft_bis, reihenfolge)
SELECT m.id, d.name, d.von, d.bis, d.r
FROM mandant m
CROSS JOIN (VALUES
  ('Tagdienst', NULL::time, NULL::time, 1),
  ('Nachtdienst mit Bereitschaft', '23:00'::time, '06:00'::time, 2),
  ('Rufbereitschaft', NULL::time, NULL::time, 3)
) AS d(name, von, bis, r)
ON CONFLICT DO NOTHING;
