-- Feste Kosten: zentral beim Traeger festlegen, was jeden Monat vom HZL
-- abgezogen wird (Wunsch Dennis 19.12.2026: "allgemeine Kosten einstellen,
-- was automatisch vom HZL abgezogen wird, je nach Einstellung je Klienten").
-- Konzept feste-kosten/konzept-feste-kosten.md. Entscheidungen von Dennis am
-- 19.12.2026:
--   * Aendert der Traeger einen Betrag, gilt der neue Betrag ab dem gewaehlten
--     Monat automatisch bei allen, die den Standard nutzen.
--   * Ob auch ohne Auszahlungsregel abgezogen wird, ist je Position
--     einstellbar ("vielleicht hat jemand eine Sonderregel").
--   * Euro UND Prozent.
--   * Festlegen darf, wer das Recht dafuer zugewiesen bekommen hat
--     (kassenbuch.feste-kosten, neu).
--
-- Bauweise (Regel 4): die Abzuege eines Monats werden beim Lesen aus
-- Position, Betrag (Traeger oder Haus) und Eintrag der Person ABGELEITET und
-- nicht in jede Auszahlungsregel kopiert. Sonst muesste eine Strompreis-
-- aenderung jede Regel anfassen -- genau das soll wegfallen. Was einmal
-- gebucht ist, bleibt (Kassenbuch unveraenderlich); deshalb sind Betraege und
-- Personen-Eintraege versioniert ("gilt ab") statt ueberschrieben.

-- ---------------------------------------------------------------------------
-- 1. Position: welche Buchungsart, fuer wen
-- ---------------------------------------------------------------------------
CREATE TABLE feste_kosten (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id  uuid NOT NULL REFERENCES mandant(id),
  typ_id      uuid NOT NULL,
  -- alle: jede Person; haeuser: nur in den gewaehlten Haeusern (Belegung am
  -- Monatsersten); auswahl: nur, wem es in der Akte zugeordnet wird.
  gilt_fuer   text NOT NULL CHECK (gilt_fuer IN ('alle', 'haeuser', 'auswahl')),
  -- Auch bei Personen ohne Auszahlungsregel abziehen (dann nur ueber die
  -- Monatsumbuchung). Ein Prozent-Betrag braucht trotzdem eine Regel: ohne
  -- Monatsbetrag gibt es nichts, wovon Prozent gerechnet werden koennte.
  ohne_regel  boolean NOT NULL DEFAULT true,
  aktiv       boolean NOT NULL DEFAULT true,
  angelegt_von uuid NOT NULL,
  angelegt_am timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, mandant_id),
  -- Je Art nur eine Position: zwei Positionen "Stromgeld" waeren zwei
  -- Wahrheiten darueber, was Strom kostet.
  UNIQUE (mandant_id, typ_id),
  FOREIGN KEY (typ_id, mandant_id) REFERENCES kassenbuchung_typ (id, mandant_id),
  FOREIGN KEY (angelegt_von, mandant_id) REFERENCES benutzer (id, mandant_id)
);
ALTER TABLE feste_kosten ENABLE ROW LEVEL SECURITY;
ALTER TABLE feste_kosten FORCE ROW LEVEL SECURITY;
CREATE POLICY feste_kosten_isolation ON feste_kosten
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
-- Wie die Listen (0092): umstellen und sperren ja, loeschen nein -- an einer
-- Position haengen Personen-Eintraege und gebuchte Monate.
REVOKE UPDATE, DELETE ON feste_kosten FROM zimmerakte_app;
GRANT UPDATE (gilt_fuer, ohne_regel, aktiv) ON feste_kosten TO zimmerakte_app;

-- Haeuser einer Position mit gilt_fuer = 'haeuser'. Eine Einstellung, keine
-- Buchung: der Service ersetzt die Liste beim Speichern.
CREATE TABLE feste_kosten_haus (
  mandant_id      uuid NOT NULL REFERENCES mandant(id),
  feste_kosten_id uuid NOT NULL,
  standort_id     uuid NOT NULL,
  PRIMARY KEY (feste_kosten_id, standort_id),
  FOREIGN KEY (feste_kosten_id, mandant_id) REFERENCES feste_kosten (id, mandant_id),
  FOREIGN KEY (standort_id, mandant_id) REFERENCES standort (id, mandant_id)
);
ALTER TABLE feste_kosten_haus ENABLE ROW LEVEL SECURITY;
ALTER TABLE feste_kosten_haus FORCE ROW LEVEL SECURITY;
CREATE POLICY feste_kosten_haus_isolation ON feste_kosten_haus
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE ON feste_kosten_haus FROM zimmerakte_app;

-- ---------------------------------------------------------------------------
-- 2. Betrag ab einem Monat, fuer den Traeger (standort_id NULL) oder ein Haus
-- ---------------------------------------------------------------------------
-- Prozent in Basispunkten (500 = 5,00 %) vom Monatsbetrag der
-- Auszahlungsregel: ganze Zahlen, damit Server und Browser gleich runden.
CREATE TABLE feste_kosten_betrag (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id      uuid NOT NULL REFERENCES mandant(id),
  feste_kosten_id uuid NOT NULL,
  standort_id     uuid,
  gilt_ab         date NOT NULL CHECK (extract(day FROM gilt_ab) = 1),
  art             text NOT NULL CHECK (art IN ('euro', 'prozent')),
  betrag_cent     integer CHECK (betrag_cent > 0 AND betrag_cent <= 100000000),
  prozent_bp      integer CHECK (prozent_bp > 0 AND prozent_bp < 10000),
  angelegt_von    uuid NOT NULL,
  angelegt_am     timestamptz NOT NULL DEFAULT now(),
  CHECK ((art = 'euro') = (betrag_cent IS NOT NULL)),
  CHECK ((art = 'prozent') = (prozent_bp IS NOT NULL)),
  FOREIGN KEY (feste_kosten_id, mandant_id) REFERENCES feste_kosten (id, mandant_id),
  FOREIGN KEY (standort_id, mandant_id) REFERENCES standort (id, mandant_id),
  FOREIGN KEY (angelegt_von, mandant_id) REFERENCES benutzer (id, mandant_id)
);
-- Ein Betrag je Position, Haus (oder Traeger) und Monat.
CREATE UNIQUE INDEX feste_kosten_betrag_eindeutig
  ON feste_kosten_betrag (feste_kosten_id, COALESCE(standort_id, '00000000-0000-0000-0000-000000000000'::uuid), gilt_ab);
ALTER TABLE feste_kosten_betrag ENABLE ROW LEVEL SECURITY;
ALTER TABLE feste_kosten_betrag FORCE ROW LEVEL SECURITY;
CREATE POLICY feste_kosten_betrag_isolation ON feste_kosten_betrag
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
-- Nie aendern: ein neuer Betrag ist eine neue Zeile ab einem Monat. Nur ein
-- Betrag, der noch nicht begonnen hat, darf zurueckgenommen werden (Service
-- prueft: gilt_ab nach dem laufenden Monat) -- danach ist er womoeglich
-- schon gebucht.
REVOKE UPDATE ON feste_kosten_betrag FROM zimmerakte_app;

-- ---------------------------------------------------------------------------
-- 3. Eintrag je Person ab einem Monat
-- ---------------------------------------------------------------------------
--   standard  -- Standard nutzen (bei 'auswahl': zugeordnet; sonst beendet es
--                eine fruehere Abweichung)
--   betrag    -- eigener Betrag (Euro oder Prozent)
--   entfaellt -- bei dieser Person nicht abziehen
CREATE TABLE feste_kosten_person (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id      uuid NOT NULL REFERENCES mandant(id),
  feste_kosten_id uuid NOT NULL,
  klient_id       uuid NOT NULL,
  gilt_ab         date NOT NULL CHECK (extract(day FROM gilt_ab) = 1),
  wirkung         text NOT NULL CHECK (wirkung IN ('standard', 'betrag', 'entfaellt')),
  art             text CHECK (art IN ('euro', 'prozent')),
  betrag_cent     integer CHECK (betrag_cent > 0 AND betrag_cent <= 100000000),
  prozent_bp      integer CHECK (prozent_bp > 0 AND prozent_bp < 10000),
  grund           text CHECK (char_length(grund) <= 300),
  angelegt_von    uuid NOT NULL,
  angelegt_am     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (feste_kosten_id, klient_id, gilt_ab),
  CHECK ((wirkung = 'betrag') = (art IS NOT NULL)),
  CHECK (art IS DISTINCT FROM 'euro' OR (betrag_cent IS NOT NULL AND prozent_bp IS NULL)),
  CHECK (art IS DISTINCT FROM 'prozent' OR (prozent_bp IS NOT NULL AND betrag_cent IS NULL)),
  CHECK (art IS NOT NULL OR (betrag_cent IS NULL AND prozent_bp IS NULL)),
  -- Wer abweicht, sagt warum: die Leitung muss es dem Amt erklaeren koennen.
  CHECK (wirkung = 'standard' OR char_length(btrim(grund)) >= 3),
  FOREIGN KEY (feste_kosten_id, mandant_id) REFERENCES feste_kosten (id, mandant_id),
  FOREIGN KEY (klient_id, mandant_id) REFERENCES klient (id, mandant_id),
  FOREIGN KEY (angelegt_von, mandant_id) REFERENCES benutzer (id, mandant_id)
);
CREATE INDEX feste_kosten_person_klient_idx ON feste_kosten_person (klient_id, gilt_ab);
ALTER TABLE feste_kosten_person ENABLE ROW LEVEL SECURITY;
ALTER TABLE feste_kosten_person FORCE ROW LEVEL SECURITY;
CREATE POLICY feste_kosten_person_isolation ON feste_kosten_person
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
-- Wie beim Betrag: nie aendern, nur ein noch nicht begonnener Eintrag darf
-- zurueckgenommen werden.
REVOKE UPDATE ON feste_kosten_person FROM zimmerakte_app;

-- ---------------------------------------------------------------------------
-- 4. Recht
-- ---------------------------------------------------------------------------
-- Wer heute Buchungsarten pflegt, bekommt das neue Recht mit -- danach
-- vergibt es der Traeger frei im Rechte-Editor.
INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt)
SELECT r.mandant_id, r.account_typ_id, 'kassenbuch', 'feste-kosten', r.scope, r.erlaubt
FROM account_typ_recht r
WHERE r.modul = 'kassenbuch' AND r.aktion = 'typen-verwalten'
ON CONFLICT (account_typ_id, modul, aktion) DO NOTHING;
