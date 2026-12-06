-- Aufgaben nach Regeln, Stufe 3 (Konzept "Automatische Aufgaben nach Regeln",
-- freigegeben 05.12.2026, Stufe 3 freigegeben 06.12.2026).
--
-- Warum so:
-- - Vier Arten von Ausloesern (Konzept "Ausloeser in ganz hecaso"):
--     Frist        eine Zeit vor oder nach einem Datum (Stufe 2),
--     Ereignis     sobald etwas passiert ist (Konto angelegt, Formular
--                  abgeschlossen, Anwaerter:in angenommen),
--     Ueberwachung solange etwas fehlt oder liegen bleibt; die Aufgabe
--                  schliesst sich von selbst, sobald die Ursache weg ist,
--     Zeitplan     regelmaessig je Einrichtung.
--   Alle vier laufen durch DENSELBEN Fall-Mechanismus wie die Fristen
--   (aufgabe_regel_fall, ein Fall je Regel, UNIQUE). Kein Ereignisprotokoll:
--   ein Ereignis wird aus den Daten abgeleitet (erstellt_am, abgeschlossen_am,
--   entschieden_am), wie es CLAUDE.md Regel 4 verlangt -- ein zweiter Ort fuer
--   "ist passiert" liefe irgendwann auseinander.
-- - Ein Ueberwachungsfall traegt den Beginn des Zustands im Schluessel
--   ("kein Tagesbericht seit dem 03.12."). Kommt ein Bericht, verschwindet
--   der Fall und die offene Aufgabe entfaellt von selbst; bleibt es wieder
--   liegen, ist das ein neuer Fall mit neuer Aufgabe.
-- - Nachfassen: ist eine Aufgabe aus einer Regel n Tage ueberfaellig, holt der
--   Lauf einmal die Einrichtungs- oder Bereichsleitung dazu. Gemerkt in
--   aufgabe.nachgefasst_am, das nur der Lauf setzen darf.
-- - Die beiden festen Erinnerungen (Kostenuebernahme 0071, Vereinbarung 0081)
--   werden zu je einer eingeschalteten Regel je Traeger. Statt drei Aufgaben
--   (90, 60, 30 Tage) entsteht EINE, 90 Tage vorher, faellig 30 Tage vor dem
--   Ende, mit Nachfassen bei der Leitung -- eine Sache, eine Aufgabe, und
--   wer sie liegen laesst, faellt auf. Schon erinnerte Faelle werden als Fall
--   uebernommen, damit nichts doppelt kommt.
-- - Wird ein Konto deaktiviert, gehen offene Aufgaben MIT Bezug, bei denen
--   niemand Aktives mehr zustaendig ist, an die Leitung der Einrichtung
--   (Konzept "Was passiert, wenn": gilt immer, ohne Regel). Persoenliche
--   Aufgaben bleiben privat.

-- --- Regel: neue Ausloeser, Parameter, Nachfassen ------------------------------
ALTER TABLE aufgabe_regel DROP CONSTRAINT aufgabe_regel_ausloeser_check;
ALTER TABLE aufgabe_regel ADD CONSTRAINT aufgabe_regel_ausloeser_check CHECK (ausloeser IN (
  -- Frist
  'auszug_geplant', 'einzug', 'kostenuebernahme_ende', 'hilfeplan_ende', 'hilfeplan_gespraech',
  'hilfeplan_ziel', 'geburtstag', 'vereinbarung_ende', 'auszahlungsregel_ende', 'vertretung_ende',
  -- Ereignis
  'anwaerter_angenommen', 'formular_abgeschlossen', 'konto_neu', 'konto_deaktiviert',
  -- Ueberwachung
  'kein_tagesbericht', 'keine_kostenuebernahme', 'keine_bezugsbetreuung', 'beleg_fehlt',
  'entwurf_liegt', 'zimmer_leer', 'arbeitszeit_offen',
  -- Zeitplan
  'zeitplan'));

ALTER TABLE aufgabe_regel DROP CONSTRAINT aufgabe_regel_empfaenger_check;
ALTER TABLE aufgabe_regel ADD CONSTRAINT aufgabe_regel_empfaenger_check CHECK (
  cardinality(empfaenger) BETWEEN 1 AND 6
  AND empfaenger <@ ARRAY['bezugsbetreuung', 'einrichtungsleitung', 'bereichsleitung', 'person', 'team', 'beteiligt']::text[]);

ALTER TABLE aufgabe_regel
  -- Nur fuer "Formular abgeschlossen" / "Entwurf liegt": welches Formular
  -- (leer = alle). Ein Verweis, kein Freitext, damit eine Umbenennung die
  -- Regel nicht still ins Leere laufen laesst.
  ADD COLUMN formular_id uuid,
  -- Nur fuer den Zeitplan: erster Termin; abstand_wert/-einheit ist dann der Takt.
  ADD COLUMN zeitplan_ab date,
  ADD COLUMN nachfassen_tage integer CHECK (nachfassen_tage BETWEEN 1 AND 90),
  ADD COLUMN nachfassen_an text CHECK (nachfassen_an IN ('einrichtungsleitung', 'bereichsleitung')),
  ADD CONSTRAINT aufgabe_regel_formular_fk FOREIGN KEY (formular_id, mandant_id) REFERENCES formular(id, mandant_id),
  ADD CONSTRAINT aufgabe_regel_formular_nur_formular CHECK (
    formular_id IS NULL OR ausloeser IN ('formular_abgeschlossen', 'entwurf_liegt')),
  ADD CONSTRAINT aufgabe_regel_zeitplan CHECK (
    (ausloeser = 'zeitplan') = (zeitplan_ab IS NOT NULL) AND (ausloeser <> 'zeitplan' OR abstand_wert >= 1)),
  ADD CONSTRAINT aufgabe_regel_nachfassen CHECK ((nachfassen_tage IS NULL) = (nachfassen_an IS NULL));

-- Fall: dazu Zimmer (Zimmer steht leer) und die beteiligte Person (wer
-- gebucht hat, wessen Konto neu ist) -- fuer den Empfaenger "Beteiligte
-- Person" und den Platzhalter {person}, der wie {klient} beim Lesen
-- gefuellt wird.
ALTER TABLE zimmer ADD CONSTRAINT zimmer_id_mandant_uq UNIQUE (id, mandant_id);
ALTER TABLE aufgabe_regel_fall
  ADD COLUMN zimmer_id uuid,
  ADD COLUMN person_id uuid,
  ADD CONSTRAINT aufgabe_regel_fall_zimmer_fk FOREIGN KEY (zimmer_id, mandant_id) REFERENCES zimmer(id, mandant_id),
  ADD CONSTRAINT aufgabe_regel_fall_person_fk FOREIGN KEY (person_id, mandant_id) REFERENCES benutzer(id, mandant_id);

-- Nicht in den Spalten-GRANTs von 0097: die App-Rolle kann es weder setzen
-- noch zuruecknehmen.
ALTER TABLE aufgabe ADD COLUMN nachgefasst_am timestamptz;

ALTER TABLE aufgabe_zustaendig DROP CONSTRAINT aufgabe_zustaendig_herkunft_check;
ALTER TABLE aufgabe_zustaendig ADD CONSTRAINT aufgabe_zustaendig_herkunft_check CHECK (herkunft IS NULL OR herkunft IN (
  'bezugsbetreuung', 'einrichtungsleitung', 'bereichsleitung', 'person', 'beteiligt', 'nachfassen'));

-- --- Art eines Ausloesers ----------------------------------------------------------
CREATE FUNCTION aufgabe_ausloeser_art(p_ausloeser text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_ausloeser IN ('anwaerter_angenommen', 'formular_abgeschlossen', 'konto_neu', 'konto_deaktiviert') THEN 'ereignis'
    WHEN p_ausloeser IN ('kein_tagesbericht', 'keine_kostenuebernahme', 'keine_bezugsbetreuung', 'beleg_fehlt',
                         'entwurf_liegt', 'zimmer_leer', 'arbeitszeit_offen') THEN 'ueberwachung'
    WHEN p_ausloeser = 'zeitplan' THEN 'zeitplan'
    ELSE 'frist'
  END
$$;

-- Einrichtung einer Person: die erste Einrichtung ueber ihren Stellen im
-- Organigramm (eigene Einheit oder darueber). Fuer Faelle ohne Klient:in
-- (neues Konto, Arbeitszeit), damit "Einrichtungsleitung" jemanden findet.
CREATE FUNCTION aufgabe_benutzer_standort(m uuid, p_benutzer uuid)
RETURNS uuid
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT ou.standort_id
  FROM org_position_besetzung pb
  JOIN org_position p ON p.id = pb.position_id AND p.aktiv
  JOIN org_unit_closure c ON c.descendant_id = p.org_unit_id
  JOIN org_unit ou ON ou.id = c.ancestor_id AND ou.standort_id IS NOT NULL
  WHERE pb.mandant_id = m AND pb.benutzer_id = p_benutzer
    AND pb.gueltig_ab <= CURRENT_DATE AND (pb.gueltig_bis IS NULL OR pb.gueltig_bis >= CURRENT_DATE)
  ORDER BY c.depth, ou.name
  LIMIT 1
$$;

-- --- Faelle aller Ausloeser -------------------------------------------------------
-- Neue Signatur (Zimmer, Person, Formular, Zeitplan): die Fassung aus 0097
-- wird ersetzt, ihre Rechnung fuer die Fristen bleibt Zeile fuer Zeile gleich.
DROP FUNCTION aufgabe_regel_kandidaten(uuid, text, integer, text, text, uuid[]);
DROP FUNCTION aufgabe_ausloeser_faelle(uuid, text);

CREATE FUNCTION aufgabe_ausloeser_faelle(m uuid, p_ausloeser text, p_formular uuid,
                                         p_wert integer, p_einheit text, p_zeitplan_ab date)
RETURNS TABLE (fall_schluessel text, klient_id uuid, standort_id uuid, zimmer_id uuid, person_id uuid, stichtag date)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  WITH aktiv AS (
    SELECT k.id FROM klient k
    WHERE k.mandant_id = m AND k.anonymisiert_am IS NULL AND k.archiviert_am IS NULL
  ),
  wohnt AS (
    SELECT DISTINCT ON (b.klient_id) b.klient_id, z.standort_id
    FROM belegung b JOIN zimmer z ON z.id = b.zimmer_id
    WHERE b.mandant_id = m
    ORDER BY b.klient_id, (b.einzug <= CURRENT_DATE AND (b.auszug IS NULL OR b.auszug > CURRENT_DATE)) DESC, b.einzug DESC
  ),
  -- Wer gerade wohnt (fuer die Ueberwachung: nur laufende Belegungen zaehlen).
  wohnt_jetzt AS (
    SELECT DISTINCT ON (b.klient_id) b.id AS belegung_id, b.klient_id, b.einzug, z.standort_id
    FROM belegung b JOIN zimmer z ON z.id = b.zimmer_id
    WHERE b.mandant_id = m AND b.einzug <= CURRENT_DATE AND (b.auszug IS NULL OR b.auszug > CURRENT_DATE)
    ORDER BY b.klient_id, b.einzug DESC
  ),
  -- Zeitplan: der aktuelle Termin (letzter bis heute) und der naechste.
  -- Immer ab dem Starttermin gerechnet (start + n * Takt), damit ein
  -- Monatsende nicht von 31. ueber 28. auf 28. wegrutscht.
  termine AS (
    SELECT max(t.tag) FILTER (WHERE t.tag <= CURRENT_DATE) AS aktuell,
           min(t.tag) FILTER (WHERE t.tag > CURRENT_DATE) AS naechster
    FROM (
      SELECT (p_zeitplan_ab + aufgabe_regel_abstand(n * p_wert, p_einheit))::date AS tag
      FROM generate_series(0, CASE WHEN p_ausloeser = 'zeitplan' AND p_zeitplan_ab IS NOT NULL AND p_wert >= 1
                                   THEN 3700 ELSE -1 END) n
    ) t
  ),
  roh AS (
    -- ===== Fristen (aus 0097 unveraendert) =====
    SELECT 'belegung:' || b.id AS fall_schluessel, b.klient_id, z.standort_id, NULL::uuid AS zimmer_id,
           NULL::uuid AS person_id, b.auszug_geplant AS stichtag
    FROM belegung b JOIN zimmer z ON z.id = b.zimmer_id
    WHERE p_ausloeser = 'auszug_geplant' AND b.mandant_id = m
      AND b.auszug_geplant IS NOT NULL
      AND (b.auszug IS NULL OR b.auszug > CURRENT_DATE - 90)
    UNION ALL
    SELECT 'belegung:' || b.id, b.klient_id, z.standort_id, NULL, NULL, b.einzug
    FROM belegung b JOIN zimmer z ON z.id = b.zimmer_id
    WHERE p_ausloeser = 'einzug' AND b.mandant_id = m
    UNION ALL
    SELECT 'ku:' || ko.id, ko.klient_id, w.standort_id, NULL, NULL, ko.bis
    FROM kostenuebernahme ko LEFT JOIN wohnt w ON w.klient_id = ko.klient_id
    WHERE p_ausloeser = 'kostenuebernahme_ende' AND ko.mandant_id = m AND ko.bis IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM kostenuebernahme folge
        WHERE folge.klient_id = ko.klient_id AND folge.id <> ko.id
          AND folge.von <= ko.bis AND (folge.bis IS NULL OR folge.bis > ko.bis))
    UNION ALL
    SELECT 'hp:' || h.id, h.klient_id, w.standort_id, NULL, NULL, h.bis
    FROM hilfeplan h LEFT JOIN wohnt w ON w.klient_id = h.klient_id
    WHERE p_ausloeser = 'hilfeplan_ende' AND h.mandant_id = m AND h.bis IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM hilfeplan n WHERE n.klient_id = h.klient_id AND n.von > h.von)
    UNION ALL
    SELECT 'hpg:' || h.id || ':' || h.naechstes_gespraech, h.klient_id, w.standort_id, NULL, NULL, h.naechstes_gespraech
    FROM hilfeplan h LEFT JOIN wohnt w ON w.klient_id = h.klient_id
    WHERE p_ausloeser = 'hilfeplan_gespraech' AND h.mandant_id = m AND h.naechstes_gespraech IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM hilfeplan n WHERE n.klient_id = h.klient_id AND n.von > h.von)
    UNION ALL
    SELECT 'hpz:' || zi.id, zi.klient_id, w.standort_id, NULL, NULL, zi.faellig_am
    FROM hilfeplan_ziel zi LEFT JOIN wohnt w ON w.klient_id = zi.klient_id
    WHERE p_ausloeser = 'hilfeplan_ziel' AND zi.mandant_id = m AND zi.faellig_am IS NOT NULL AND zi.verworfen_am IS NULL
    UNION ALL
    SELECT 'geb:' || k.id || ':' || j.jahr, k.id, w.standort_id, NULL, NULL,
           (k.geburtsdatum + make_interval(years => j.jahr - extract(year FROM k.geburtsdatum)::int))::date
    FROM klient k
    JOIN wohnt w ON w.klient_id = k.id
    CROSS JOIN (VALUES (extract(year FROM CURRENT_DATE)::int), (extract(year FROM CURRENT_DATE)::int + 1)) j(jahr)
    WHERE p_ausloeser = 'geburtstag' AND k.mandant_id = m AND k.geburtsdatum IS NOT NULL
      AND EXISTS (SELECT 1 FROM belegung b WHERE b.klient_id = k.id AND b.einzug <= CURRENT_DATE AND (b.auszug IS NULL OR b.auszug > CURRENT_DATE))
    UNION ALL
    -- Neu gegenueber 0097: nur aktive Einrichtungen, wie die feste Erinnerung
    -- aus 0081, die diese Regel ersetzt.
    SELECT 'sv:' || v.id, NULL::uuid, v.standort_id, NULL, NULL, v.gueltig_bis
    FROM standort_vereinbarung v
    JOIN standort vst ON vst.id = v.standort_id AND vst.aktiv
    WHERE p_ausloeser = 'vereinbarung_ende' AND v.mandant_id = m AND v.gueltig_bis IS NOT NULL AND v.storniert_am IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM standort_vereinbarung folge
        WHERE folge.standort_id = v.standort_id AND folge.art = v.art AND folge.id <> v.id
          AND folge.storniert_am IS NULL AND folge.gueltig_von > v.gueltig_von
          AND folge.gueltig_von <= v.gueltig_bis + 1
          AND (folge.gueltig_bis IS NULL OR folge.gueltig_bis > v.gueltig_bis))
    UNION ALL
    -- ===== Fristen, neu in Stufe 3 =====
    -- Auszahlungsregel endet und keine weitere schliesst an.
    SELECT 'ar:' || ar.id, ar.klient_id, w.standort_id, NULL, NULL, ar.gilt_bis
    FROM auszahlungsregel ar LEFT JOIN wohnt w ON w.klient_id = ar.klient_id
    WHERE p_ausloeser = 'auszahlungsregel_ende' AND ar.mandant_id = m AND ar.gilt_bis IS NOT NULL AND ar.aufgehoben_am IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM auszahlungsregel folge
        WHERE folge.klient_id = ar.klient_id AND folge.id <> ar.id AND folge.aufgehoben_am IS NULL
          AND folge.gilt_ab > ar.gilt_ab AND folge.gilt_ab <= ar.gilt_bis + 1)
    UNION ALL
    -- Vertretung endet: beteiligt ist die vertretene Person (sie kommt zurueck).
    SELECT 'vt:' || d.id, NULL, aufgabe_benutzer_standort(m, d.vertretener_benutzer_id), NULL, d.vertretener_benutzer_id, d.bis
    FROM delegation d
    WHERE p_ausloeser = 'vertretung_ende' AND d.mandant_id = m AND d.bis IS NOT NULL
      AND d.widerrufen_am IS NULL AND d.status::text IN ('aktiv', 'genehmigt')
    UNION ALL
    -- ===== Ereignisse: Tag des Ereignisses, aus den Daten abgeleitet =====
    SELECT 'anw:' || a.id, a.klient_id, w.standort_id, NULL, a.entschieden_von,
           (a.entschieden_am AT TIME ZONE 'Europe/Berlin')::date
    FROM anwaerter a LEFT JOIN wohnt w ON w.klient_id = a.klient_id
    WHERE p_ausloeser = 'anwaerter_angenommen' AND a.mandant_id = m AND a.status = 'angenommen'
    UNION ALL
    SELECT 'prot:' || p.id, p.klient_id, COALESCE(p.standort_id, w.standort_id), NULL, p.autor_id,
           (p.abgeschlossen_am AT TIME ZONE 'Europe/Berlin')::date
    FROM protokoll p
    JOIN formular_version fv ON fv.id = p.formular_version_id
    LEFT JOIN wohnt w ON w.klient_id = p.klient_id
    WHERE p_ausloeser = 'formular_abgeschlossen' AND p.mandant_id = m AND p.abgeschlossen_am IS NOT NULL
      AND (p_formular IS NULL OR fv.formular_id = p_formular)
    UNION ALL
    SELECT 'neu:' || b.id, NULL, aufgabe_benutzer_standort(m, b.id), NULL, b.id,
           (b.erstellt_am AT TIME ZONE 'Europe/Berlin')::date
    FROM benutzer b
    WHERE p_ausloeser = 'konto_neu' AND b.mandant_id = m AND b.aktiv
    UNION ALL
    -- Deaktivieren steht nur im Protokoll (audit_log); gilt, solange das
    -- Konto noch deaktiviert ist. Ein zweites Deaktivieren ist ein neuer Fall.
    SELECT DISTINCT ON (b.id) 'deakt:' || b.id || ':' || (al.erstellt_am AT TIME ZONE 'Europe/Berlin')::date,
           NULL, aufgabe_benutzer_standort(m, b.id), NULL, b.id, (al.erstellt_am AT TIME ZONE 'Europe/Berlin')::date
    FROM benutzer b
    JOIN audit_log al ON al.objekt_id = b.id AND al.mandant_id = m
      AND al.modul = 'mitarbeitende' AND al.aktion = 'deaktivieren' AND al.objekt_typ = 'benutzer'
    WHERE p_ausloeser = 'konto_deaktiviert' AND b.mandant_id = m AND NOT b.aktiv
    UNION ALL
    -- ===== Ueberwachung: Beginn des Zustands, solange er besteht =====
    -- Kein Tagesbericht: seit dem letzten Bericht (oder dem Einzug).
    SELECT 'tb:' || wj.klient_id || ':' || s.seit, wj.klient_id, wj.standort_id, NULL, NULL, s.seit
    FROM wohnt_jetzt wj
    CROSS JOIN LATERAL (
      SELECT GREATEST(wj.einzug, (SELECT max(tb.datum) FROM tagesbericht tb WHERE tb.klient_id = wj.klient_id)) AS seit
    ) s
    WHERE p_ausloeser = 'kein_tagesbericht'
    UNION ALL
    -- Keine gueltige Kostenuebernahme: seit dem Ende der letzten (oder dem Einzug).
    SELECT 'oku:' || wj.klient_id || ':' || s.seit, wj.klient_id, wj.standort_id, NULL, NULL, s.seit
    FROM wohnt_jetzt wj
    CROSS JOIN LATERAL (
      SELECT GREATEST(wj.einzug, (SELECT max(ko.bis) + 1 FROM kostenuebernahme ko
                                  WHERE ko.klient_id = wj.klient_id AND ko.bis < CURRENT_DATE)) AS seit
    ) s
    WHERE p_ausloeser = 'keine_kostenuebernahme'
      AND NOT EXISTS (SELECT 1 FROM kostenuebernahme ko WHERE ko.klient_id = wj.klient_id
                        AND ko.von <= CURRENT_DATE AND (ko.bis IS NULL OR ko.bis >= CURRENT_DATE))
    UNION ALL
    -- Keine (aktive) Bezugsbetreuung: seit dem Einzug. Wann sie wegfiel,
    -- steht nirgends -- ein Fall je Belegung.
    SELECT 'obb:' || wj.belegung_id, wj.klient_id, wj.standort_id, NULL, NULL, wj.einzug
    FROM wohnt_jetzt wj
    LEFT JOIN klient_stammdaten st ON st.klient_id = wj.klient_id
    LEFT JOIN benutzer bb ON bb.id = st.bezugsbetreuer_id AND bb.aktiv
    WHERE p_ausloeser = 'keine_bezugsbetreuung' AND bb.id IS NULL
    UNION ALL
    -- Beleg fehlt: nur Buchungsarten, die einen Beleg verlangen (0095,
    -- beleg_noetig); am Kopf der Buchung, nicht storniert, ohne gueltigen Beleg.
    SELECT 'beleg:' || kb.id, kb.klient_id,
           COALESCE(kb.standort_id, kb.hauskonto_standort_id, w.standort_id), NULL, kb.gebucht_von, kb.datum
    FROM kassenbuchung kb
    JOIN kassenbuchung_typ ty ON ty.id = kb.typ_id AND ty.beleg_noetig
    LEFT JOIN wohnt w ON w.klient_id = kb.klient_id
    WHERE p_ausloeser = 'beleg_fehlt' AND kb.mandant_id = m AND NOT kb.storniert
      AND (kb.sammel_pos IS NULL OR kb.sammel_pos = 1)
      AND kb.datum >= CURRENT_DATE - 400
      AND NOT EXISTS (SELECT 1 FROM kassenbuchung_beleg kbb WHERE kbb.kassenbuchung_id = kb.id AND kbb.ersetzt_am IS NULL)
    UNION ALL
    -- Entwurf liegt: Protokoll nicht abgeschlossen, seit dem Anlegen.
    SELECT 'entw:' || p.id, p.klient_id, COALESCE(p.standort_id, w.standort_id), NULL, p.autor_id,
           (p.erstellt_am AT TIME ZONE 'Europe/Berlin')::date
    FROM protokoll p
    JOIN formular_version fv ON fv.id = p.formular_version_id
    LEFT JOIN wohnt w ON w.klient_id = p.klient_id
    WHERE p_ausloeser = 'entwurf_liegt' AND p.mandant_id = m AND p.abgeschlossen_am IS NULL
      AND (p_formular IS NULL OR fv.formular_id = p_formular)
    UNION ALL
    -- Zimmer steht leer: seit dem letzten Auszug (oder seit es das Zimmer gibt).
    SELECT 'leer:' || z.id || ':' || s.seit, NULL, z.standort_id, z.id, NULL, s.seit
    FROM zimmer z
    JOIN standort st ON st.id = z.standort_id AND st.aktiv
    CROSS JOIN LATERAL (
      SELECT COALESCE((SELECT max(b.auszug) FROM belegung b WHERE b.zimmer_id = z.id AND b.auszug <= CURRENT_DATE),
                      (z.erstellt_am AT TIME ZONE 'Europe/Berlin')::date) AS seit
    ) s
    WHERE p_ausloeser = 'zimmer_leer' AND z.mandant_id = m AND z.aktiv
      AND NOT EXISTS (SELECT 1 FROM belegung b WHERE b.zimmer_id = z.id
                        AND b.einzug <= CURRENT_DATE AND (b.auszug IS NULL OR b.auszug > CURRENT_DATE))
    UNION ALL
    -- Arbeitszeit-Monat nicht abgeschlossen: Monat mit Eintraegen, dessen
    -- letzter Schritt nicht "abgezeichnet" ist; die zwei Vormonate.
    SELECT 'az:' || mo.benutzer_id || ':' || mo.monat, NULL, aufgabe_benutzer_standort(m, mo.benutzer_id), NULL,
           mo.benutzer_id, (mo.monat + interval '1 month')::date
    FROM (
      SELECT DISTINCT e.benutzer_id, date_trunc('month', e.beginn AT TIME ZONE 'Europe/Berlin')::date AS monat
      FROM arbeitszeit_eintrag e
      WHERE p_ausloeser = 'arbeitszeit_offen' AND e.mandant_id = m AND NOT e.entfernt
        AND e.beginn >= date_trunc('month', CURRENT_DATE) - interval '2 months'
        AND e.beginn < date_trunc('month', CURRENT_DATE)
    ) mo
    JOIN benutzer b ON b.id = mo.benutzer_id AND b.aktiv
    WHERE NOT EXISTS (
      SELECT 1 FROM arbeitszeit_monat am
      WHERE am.benutzer_id = mo.benutzer_id AND am.monat = mo.monat AND am.schritt = 'abgezeichnet'
        AND NOT EXISTS (SELECT 1 FROM arbeitszeit_monat spaeter
                        WHERE spaeter.benutzer_id = am.benutzer_id AND spaeter.monat = am.monat AND spaeter.am > am.am))
    UNION ALL
    -- ===== Zeitplan: je Einrichtung der aktuelle und der naechste Termin =====
    SELECT 'zp:' || st.id || ':' || t.tag, NULL, st.id, NULL, NULL, t.tag
    FROM standort st
    CROSS JOIN termine
    CROSS JOIN LATERAL (VALUES (termine.aktuell), (termine.naechster)) t(tag)
    WHERE p_ausloeser = 'zeitplan' AND st.mandant_id = m AND st.aktiv AND t.tag IS NOT NULL
  )
  SELECT r.fall_schluessel, r.klient_id, r.standort_id, r.zimmer_id, r.person_id, r.stichtag
  FROM roh r
  -- Fenster nur fuer Fristen und Ereignisse: eine Ueberwachung gilt, solange
  -- der Zustand besteht, auch wenn er schon lange besteht.
  WHERE (aufgabe_ausloeser_art(p_ausloeser) IN ('ueberwachung', 'zeitplan')
         OR r.stichtag BETWEEN CURRENT_DATE - 400 AND CURRENT_DATE + 800)
    AND (r.klient_id IS NULL OR r.klient_id IN (SELECT id FROM aktiv))
$$;

-- Tag, an dem die Aufgabe entsteht: Frist vor/nach dem Stichtag; Ereignis
-- und Ueberwachung n Tage danach ("seit 3 Tagen kein Bericht"); Zeitplan am
-- Termin selbst (der Abstand ist dort der Takt).
CREATE FUNCTION aufgabe_regel_kandidaten(m uuid, p_ausloeser text, p_wert integer, p_einheit text,
                                         p_richtung text, p_standorte uuid[], p_formular uuid, p_zeitplan_ab date)
RETURNS TABLE (fall_schluessel text, klient_id uuid, standort_id uuid, zimmer_id uuid, person_id uuid,
               stichtag date, ausloese date)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT f.fall_schluessel, f.klient_id, f.standort_id, f.zimmer_id, f.person_id, f.stichtag,
         CASE
           WHEN p_ausloeser = 'zeitplan' THEN f.stichtag
           WHEN p_richtung = 'vor' AND aufgabe_ausloeser_art(p_ausloeser) = 'frist'
             THEN (f.stichtag - aufgabe_regel_abstand(p_wert, p_einheit))::date
           ELSE (f.stichtag + aufgabe_regel_abstand(p_wert, p_einheit))::date
         END
  FROM aufgabe_ausloeser_faelle(m, p_ausloeser, p_formular, p_wert, p_einheit, p_zeitplan_ab) f
  WHERE p_standorte IS NULL OR f.standort_id = ANY(p_standorte)
$$;

-- Ob JETZT eine Aufgabe entsteht, je Art:
-- - Frist: wie 0097 (puenktlich seit dem Einschalten oder nachgeholt).
-- - Ereignis: nur Ereignisse seit dem Einschalten -- sonst bekaeme beim
--   Einschalten von "Neues Konto" jedes Konto der letzten Jahre eine
--   Einarbeitung --, mit einer Woche Toleranz fuer einen ausgefallenen Server.
-- - Ueberwachung und Zeitplan: sobald der Zeitpunkt erreicht ist; der Fall
--   besteht ohnehin nur, solange der Zustand besteht bzw. fuer den aktuellen
--   Termin.
CREATE FUNCTION aufgabe_regel_entsteht(p_ausloeser text, p_ausloese date, p_stichtag date, p_aktiv_seit date,
                                       p_nachholen boolean, p_richtung text)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT p_ausloese <= CURRENT_DATE AND CASE aufgabe_ausloeser_art(p_ausloeser)
    WHEN 'ereignis' THEN p_stichtag >= p_aktiv_seit AND p_ausloese >= CURRENT_DATE - 7
    WHEN 'frist' THEN aufgabe_regel_entsteht_jetzt(p_ausloese, p_stichtag, p_aktiv_seit, p_nachholen, p_richtung)
    ELSE true
  END
$$;

-- --- Empfaenger, mit "Beteiligte Person" ------------------------------------------
DROP FUNCTION aufgabe_regel_empfaenger(uuid, text[], uuid, uuid, uuid);
CREATE FUNCTION aufgabe_regel_empfaenger(m uuid, p_rollen text[], p_person uuid, p_klient uuid, p_standort uuid,
                                         p_beteiligt uuid)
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
    ELSIF v_rolle = 'beteiligt' AND p_beteiligt IS NOT NULL THEN
      SELECT ARRAY[b.id] INTO v_ids FROM benutzer b WHERE b.id = p_beteiligt AND b.mandant_id = m AND b.aktiv;
    ELSIF v_rolle IN ('einrichtungsleitung', 'bereichsleitung') THEN
      v_ids := aufgabe_leitung(m, p_standort, v_rolle);
    END IF;

    -- Rueckfall wie 0097; "Beteiligte Person" faellt wie eine feste Person
    -- auf die Leitung zurueck (z. B. Konto inzwischen deaktiviert).
    IF coalesce(cardinality(v_ids), 0) = 0 AND v_rolle IN ('bezugsbetreuung', 'person', 'beteiligt') THEN
      v_ids := aufgabe_leitung(m, p_standort, 'einrichtungsleitung');
      v_herkunft := 'einrichtungsleitung';
    END IF;
    IF coalesce(cardinality(v_ids), 0) = 0 AND v_rolle IN ('bezugsbetreuung', 'person', 'beteiligt', 'einrichtungsleitung') THEN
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

-- Leitung mit Rueckfall auf die Bereichsleitung (Nachfassen, Uebergabe).
CREATE FUNCTION aufgabe_leitung_mit_rueckfall(m uuid, p_standort uuid, p_art text)
RETURNS uuid[] LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT COALESCE(
    NULLIF(aufgabe_leitung(m, p_standort, p_art), '{}'),
    CASE WHEN p_art = 'einrichtungsleitung' THEN aufgabe_leitung(m, p_standort, 'bereichsleitung') END)
$$;

-- --- Lauf je Traeger ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION aufgabe_regeln_mandant(m uuid)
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
  v_art text;
  v_standorte uuid[];
  v_alt aufgabe_regel_fall%ROWTYPE;
  v_fall uuid;
  v_aufgabe uuid;
  v_faellig date;
  v_schluessel text[];
  v_empf uuid[];
  v_herk text[];
  v_ids uuid[];
  v_anzahl integer;
  i integer;
  v_zaehler bigint := 0;
BEGIN
  FOR rg IN SELECT * FROM aufgabe_regel r WHERE r.mandant_id = m AND r.aktiv ORDER BY r.erstellt_am LOOP
    v_art := aufgabe_ausloeser_art(rg.ausloeser);
    v_standorte := CASE WHEN rg.alle_standorte THEN NULL
                        ELSE ARRAY(SELECT rs.standort_id FROM aufgabe_regel_standort rs WHERE rs.regel_id = rg.id) END;
    v_schluessel := '{}';

    FOR f IN
      SELECT * FROM aufgabe_regel_kandidaten(m, rg.ausloeser, rg.abstand_wert, rg.abstand_einheit, rg.richtung,
                                             v_standorte, rg.formular_id, rg.zeitplan_ab)
    LOOP
      v_schluessel := v_schluessel || f.fall_schluessel;

      SELECT * INTO v_alt FROM aufgabe_regel_fall rf WHERE rf.regel_id = rg.id AND rf.fall_schluessel = f.fall_schluessel;
      IF FOUND THEN
        IF v_alt.stichtag <> f.stichtag THEN
          UPDATE aufgabe_regel_fall SET stichtag = f.stichtag WHERE id = v_alt.id;
          IF rg.faellig_bezug = 'stichtag' THEN
            UPDATE aufgabe SET faellig_am = f.stichtag - rg.faellig_tage
            WHERE regel_fall_id = v_alt.id AND erledigt_am IS NULL;
          END IF;
        END IF;
        CONTINUE;
      END IF;

      CONTINUE WHEN NOT aufgabe_regel_entsteht(rg.ausloeser, f.ausloese, f.stichtag, rg.aktiv_seit::date, rg.nachholen, rg.richtung);

      SELECT array_agg(x.benutzer_id), array_agg(x.herkunft) INTO v_empf, v_herk
      FROM aufgabe_regel_empfaenger(m, rg.empfaenger, rg.empfaenger_benutzer_id, f.klient_id, f.standort_id, f.person_id) x;
      -- Ohne Bezug UND ohne Empfaenger saehe die Aufgabe niemand (sie waere
      -- persoenlich ohne Person). Dann keinen Fall vermerken: sobald das
      -- Organigramm jemanden kennt, entsteht sie beim naechsten Lauf.
      CONTINUE WHEN f.klient_id IS NULL AND f.zimmer_id IS NULL AND f.standort_id IS NULL AND v_empf IS NULL;

      v_fall := NULL;
      INSERT INTO aufgabe_regel_fall (mandant_id, regel_id, fall_schluessel, klient_id, standort_id, zimmer_id, person_id, stichtag)
      VALUES (m, rg.id, f.fall_schluessel, f.klient_id, f.standort_id, f.zimmer_id, f.person_id, f.stichtag)
      ON CONFLICT (regel_id, fall_schluessel) DO NOTHING
      RETURNING id INTO v_fall;
      CONTINUE WHEN v_fall IS NULL;

      v_faellig := CASE rg.faellig_bezug WHEN 'stichtag' THEN f.stichtag - rg.faellig_tage
                                         ELSE CURRENT_DATE + rg.faellig_tage END;

      v_anzahl := CASE WHEN rg.je_person AND coalesce(cardinality(v_empf), 0) > 1 THEN cardinality(v_empf) ELSE 1 END;
      FOR i IN 1..v_anzahl LOOP
        -- Ein Bezug (0089): Klient:in vor Zimmer vor Einrichtung.
        INSERT INTO aufgabe (mandant_id, titel, beschreibung, prioritaet, faellig_am, klient_id, zimmer_id, standort_id,
                             erstellt_von, regel_id, regel_fall_id)
        VALUES (m, rg.titel, rg.beschreibung, rg.prioritaet, v_faellig, f.klient_id,
                CASE WHEN f.klient_id IS NULL THEN f.zimmer_id END,
                CASE WHEN f.klient_id IS NULL AND f.zimmer_id IS NULL THEN f.standort_id END,
                NULL, rg.id, v_fall)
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

    -- Fall gibt es nicht mehr: bei Fristen (Auszug zurueckgenommen) und
    -- Ueberwachung (Ursache behoben) entfallen offene Aufgaben von selbst.
    -- Bei Ereignis und Zeitplan nicht: ein Ereignis bleibt passiert, und ein
    -- Termin, der aus dem Fenster rutscht, ist nicht erledigt.
    IF v_art IN ('frist', 'ueberwachung') THEN
      UPDATE aufgabe a SET entfallen_am = now(), erledigt_am = now()
      FROM aufgabe_regel_fall rf
      WHERE a.regel_fall_id = rf.id AND rf.regel_id = rg.id AND a.erledigt_am IS NULL
        AND NOT (rf.fall_schluessel = ANY(v_schluessel));
    END IF;

    -- Die Aufgabe gehoert der Rolle (0097). Wer durch Nachfassen dazukam,
    -- bleibt: das ist kein Rollenwechsel.
    IF NOT rg.je_person THEN
      FOR e IN
        SELECT a.id, rf.klient_id, rf.standort_id, rf.person_id
        FROM aufgabe a JOIN aufgabe_regel_fall rf ON rf.id = a.regel_fall_id
        WHERE rf.regel_id = rg.id AND a.erledigt_am IS NULL
      LOOP
        SELECT array_agg(x.benutzer_id), array_agg(x.herkunft) INTO v_empf, v_herk
        FROM aufgabe_regel_empfaenger(m, rg.empfaenger, rg.empfaenger_benutzer_id, e.klient_id, e.standort_id, e.person_id) x;
        DELETE FROM aufgabe_zustaendig az
        WHERE az.aufgabe_id = e.id AND az.herkunft IS NOT NULL AND az.herkunft <> 'nachfassen'
          AND NOT (az.benutzer_id = ANY(coalesce(v_empf, '{}')));
        IF v_empf IS NOT NULL THEN
          INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id, herkunft)
          SELECT m, e.id, u.id, u.h FROM unnest(v_empf, v_herk) AS u(id, h)
          ON CONFLICT (aufgabe_id, benutzer_id) DO NOTHING;
        END IF;
      END LOOP;
    END IF;

    -- Nachfassen: einmal, wenn die Aufgabe n Tage ueberfaellig ist.
    IF rg.nachfassen_tage IS NOT NULL THEN
      FOR e IN
        SELECT a.id, rf.standort_id
        FROM aufgabe a JOIN aufgabe_regel_fall rf ON rf.id = a.regel_fall_id
        WHERE a.regel_id = rg.id AND a.erledigt_am IS NULL AND a.nachgefasst_am IS NULL
          AND a.faellig_am IS NOT NULL AND a.faellig_am + rg.nachfassen_tage <= CURRENT_DATE
      LOOP
        v_ids := aufgabe_leitung_mit_rueckfall(m, e.standort_id, rg.nachfassen_an);
        -- Niemand gefunden: beim naechsten Lauf noch einmal versuchen.
        CONTINUE WHEN coalesce(cardinality(v_ids), 0) = 0;
        INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id, herkunft)
        SELECT m, e.id, u, 'nachfassen' FROM unnest(v_ids) u
        ON CONFLICT (aufgabe_id, benutzer_id) DO NOTHING;
        UPDATE aufgabe SET nachgefasst_am = now() WHERE id = e.id;
      END LOOP;
    END IF;
  END LOOP;

  -- Konto deaktiviert (immer, ohne Regel): offene Aufgaben mit Bezug, bei
  -- denen niemand Aktives mehr zustaendig ist, gehen an die Leitung der
  -- Einrichtung. Die deaktivierte Person bleibt eingetragen (Nachvollzug).
  FOR e IN
    SELECT a.id,
           COALESCE(a.standort_id, ra.standort_id, z.standort_id,
                    (SELECT kz.standort_id FROM belegung kb JOIN zimmer kz ON kz.id = kb.zimmer_id
                     WHERE kb.klient_id = a.klient_id
                     ORDER BY (kb.auszug IS NULL AND kb.einzug <= CURRENT_DATE) DESC, kb.einzug DESC LIMIT 1)) AS standort_id
    FROM aufgabe a
    LEFT JOIN zimmer z ON z.id = a.zimmer_id
    LEFT JOIN standort_raum ra ON ra.id = a.raum_id
    WHERE a.mandant_id = m AND a.erledigt_am IS NULL
      AND num_nonnulls(a.standort_id, a.raum_id, a.zimmer_id, a.klient_id) = 1
      AND EXISTS (SELECT 1 FROM aufgabe_zustaendig az WHERE az.aufgabe_id = a.id)
      AND NOT EXISTS (SELECT 1 FROM aufgabe_zustaendig az JOIN benutzer b ON b.id = az.benutzer_id
                      WHERE az.aufgabe_id = a.id AND b.aktiv)
  LOOP
    v_ids := aufgabe_leitung_mit_rueckfall(m, e.standort_id, 'einrichtungsleitung');
    CONTINUE WHEN coalesce(cardinality(v_ids), 0) = 0;
    INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id, herkunft)
    SELECT m, e.id, u, 'einrichtungsleitung' FROM unnest(v_ids) u
    ON CONFLICT (aufgabe_id, benutzer_id) DO NOTHING;
  END LOOP;

  RETURN v_zaehler;
END;
$$;
REVOKE ALL ON FUNCTION aufgabe_regeln_mandant(uuid) FROM PUBLIC;

-- --- Feste Erinnerungen werden Regeln ----------------------------------------------
-- Die Standardregeln gehoeren zum Traeger (wie hauskonto_art, 0095): wird ein
-- Traeger geloescht, gehen Regeln und Faelle mit. Der Fall->Regel-Schluessel
-- bleibt ohne CASCADE (eine Regel mit Faellen laesst sich einzeln nicht
-- loeschen); er wird erst am Ende der Anweisung geprueft, wenn beide weg sind.
ALTER TABLE aufgabe_regel DROP CONSTRAINT aufgabe_regel_mandant_id_fkey,
  ADD CONSTRAINT aufgabe_regel_mandant_id_fkey FOREIGN KEY (mandant_id) REFERENCES mandant(id) ON DELETE CASCADE;
ALTER TABLE aufgabe_regel_standort DROP CONSTRAINT aufgabe_regel_standort_mandant_id_fkey,
  ADD CONSTRAINT aufgabe_regel_standort_mandant_id_fkey FOREIGN KEY (mandant_id) REFERENCES mandant(id) ON DELETE CASCADE;
ALTER TABLE aufgabe_regel_fall DROP CONSTRAINT aufgabe_regel_fall_mandant_id_fkey,
  ADD CONSTRAINT aufgabe_regel_fall_mandant_id_fkey FOREIGN KEY (mandant_id) REFERENCES mandant(id) ON DELETE CASCADE;

-- Je Traeger zwei eingeschaltete Regeln. Auch neue Traeger bekommen sie
-- (Trigger unten): bisher lief die Erinnerung fuer jeden Traeger, das soll
-- so bleiben.
CREATE FUNCTION aufgabe_regel_standard_anlegen(m uuid)
RETURNS void
LANGUAGE sql
SET search_path = public
AS $$
  INSERT INTO aufgabe_regel (mandant_id, name, aktiv, aktiv_seit, ausloeser, abstand_wert, abstand_einheit, richtung,
                             titel, beschreibung, prioritaet, empfaenger, faellig_bezug, faellig_tage, nachholen,
                             nachfassen_tage, nachfassen_an, vorlage)
  VALUES
    (m, 'Kostenübernahme läuft aus', true, now(), 'kostenuebernahme_ende', 90, 'tage', 'vor',
     'Kostenübernahme von {klient} endet am {datum}',
     'Bitte rechtzeitig die Verlängerung beim Amt klären und die neue Kostenübernahme in der Akte erfassen.',
     'normal', ARRAY['bezugsbetreuung'], 'stichtag', 30, true, 7, 'einrichtungsleitung', 'kostenuebernahme-erinnerung'),
    (m, 'Vereinbarung der Einrichtung läuft aus', true, now(), 'vereinbarung_ende', 90, 'tage', 'vor',
     '{einrichtung}: Vereinbarung endet am {datum}',
     'Bitte rechtzeitig die Verlängerung klären und die Folgevereinbarung im Steckbrief der Einrichtung erfassen.',
     'normal', ARRAY['einrichtungsleitung'], 'stichtag', 30, true, 7, 'bereichsleitung', 'vereinbarung-erinnerung');
$$;

SELECT aufgabe_regel_standard_anlegen(id) FROM mandant;

CREATE FUNCTION aufgabe_regel_standard_trigger() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM aufgabe_regel_standard_anlegen(NEW.id);
  RETURN NEW;
END;
$$;
CREATE TRIGGER mandant_aufgabe_regel_standard AFTER INSERT ON mandant
  FOR EACH ROW EXECUTE FUNCTION aufgabe_regel_standard_trigger();

-- Schon erinnerte Faelle uebernehmen: keine zweite Aufgabe fuer dieselbe
-- Kostenuebernahme / Vereinbarung. Offene Erinnerungsaufgaben haengen ab
-- jetzt an der Regel -- wird verlaengert, entfallen sie von selbst.
INSERT INTO aufgabe_regel_fall (mandant_id, regel_id, fall_schluessel, klient_id, standort_id, stichtag, angelegt_am)
SELECT DISTINCT ON (ko.id) ko.mandant_id, rg.id, 'ku:' || ko.id, ko.klient_id,
       (SELECT z.standort_id FROM belegung b JOIN zimmer z ON z.id = b.zimmer_id WHERE b.klient_id = ko.klient_id
        ORDER BY (b.auszug IS NULL AND b.einzug <= CURRENT_DATE) DESC, b.einzug DESC LIMIT 1),
       ko.bis, e.erzeugt_am
FROM kostenuebernahme_erinnerung e
JOIN kostenuebernahme ko ON ko.id = e.kostenuebernahme_id
JOIN aufgabe_regel rg ON rg.mandant_id = ko.mandant_id AND rg.vorlage = 'kostenuebernahme-erinnerung'
WHERE ko.bis IS NOT NULL
ORDER BY ko.id, e.erzeugt_am;

INSERT INTO aufgabe_regel_fall (mandant_id, regel_id, fall_schluessel, standort_id, stichtag, angelegt_am)
SELECT DISTINCT ON (v.id) v.mandant_id, rg.id, 'sv:' || v.id, v.standort_id, v.gueltig_bis, e.erzeugt_am
FROM standort_vereinbarung_erinnerung e
JOIN standort_vereinbarung v ON v.id = e.vereinbarung_id
JOIN aufgabe_regel rg ON rg.mandant_id = v.mandant_id AND rg.vorlage = 'vereinbarung-erinnerung'
WHERE v.gueltig_bis IS NOT NULL
ORDER BY v.id, e.erzeugt_am;

UPDATE aufgabe a SET regel_id = rf.regel_id, regel_fall_id = rf.id
FROM kostenuebernahme_erinnerung e
JOIN aufgabe_regel rg ON rg.vorlage = 'kostenuebernahme-erinnerung' AND rg.mandant_id = e.mandant_id
JOIN aufgabe_regel_fall rf ON rf.regel_id = rg.id AND rf.fall_schluessel = 'ku:' || e.kostenuebernahme_id
WHERE a.id = e.aufgabe_id;

UPDATE aufgabe a SET regel_id = rf.regel_id, regel_fall_id = rf.id
FROM standort_vereinbarung_erinnerung e
JOIN aufgabe_regel rg ON rg.vorlage = 'vereinbarung-erinnerung' AND rg.mandant_id = e.mandant_id
JOIN aufgabe_regel_fall rf ON rf.regel_id = rg.id AND rf.fall_schluessel = 'sv:' || e.vereinbarung_id
WHERE a.id = e.aufgabe_id;

-- Die festen Laeufe gibt es nicht mehr. Ihre Tabellen bleiben als Nachweis,
-- wann welche Erinnerung kam (nur lesbar, wie bisher).
DROP FUNCTION kostenuebernahme_erinnerungen_erzeugen();
DROP FUNCTION standort_vereinbarung_erinnerungen_erzeugen();
