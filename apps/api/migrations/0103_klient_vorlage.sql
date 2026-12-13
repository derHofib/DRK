-- Aufnahme-Vorlagen für „Neue Klient:in“ (Konzept 13.12.2026, Stufe 3,
-- freigegeben von Dennis: „umsetzten“).
--
-- Eine Vorlage FÜLLT NUR VOR: Einrichtung, Amt, Stunden, HZL-Rhythmus,
-- Auszahlung, ob die Kostenübernahme ab Einzug vorgeschlagen wird, welche
-- Stammdaten-Felder zusätzlich abgefragt werden und welche Formulare nach dem
-- Anlegen als Entwurf an der Akte hängen. Es gibt bewusst KEINE Spalte an
-- klient, die auf die Vorlage zeigt: wird eine Vorlage später geändert oder
-- gelöscht, ändert sich an bestehenden Akten nichts (Konzept, Abschnitt 4).
--
-- Aufgaben zur Aufnahme macht die Vorlage nicht -- dafür gibt es die
-- Aufgabenregeln (0097), sonst gäbe es zwei Orte für dieselbe Sache.
--
-- Leer starten (Empfehlung 5 im Konzept): keine Beispielvorlagen.

CREATE TABLE klient_vorlage (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- ON DELETE CASCADE wie bei amt (0102): eine Vorlage ist reine
  -- Einstellung ohne Nachweispflicht; Testträger müssen sich löschen lassen.
  mandant_id         uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE,
  bezeichnung        text NOT NULL CHECK (char_length(btrim(bezeichnung)) BETWEEN 1 AND 80),
  standort_id        uuid,
  amt_id             uuid,
  betreuungsstunden  text CHECK (char_length(betreuungsstunden) <= 100),
  hzl_rhythmus       text CHECK (hzl_rhythmus IN ('monatlich', 'woechentlich')),
  hzl_auszahlungsart text CHECK (hzl_auszahlungsart IN ('bar', 'ueberweisung')),
  ku_ab_einzug       boolean NOT NULL DEFAULT true,
  -- Nur bekannte Stammdaten-Spalten: die Liste ist zugleich die Freigabe,
  -- welche Spalten POST /klienten aus einer Vorlage heraus schreiben darf.
  zusatzfelder       text[] NOT NULL DEFAULT '{}' CHECK (zusatzfelder <@ ARRAY[
    'geburtsort', 'nationalitaet', 'sprachen', 'sorgeberechtigt', 'personensorgeberechtigte',
    'schule', 'klassenstufe', 'krankenkasse', 'versichertennummer', 'allergien',
    'vorherige_einrichtung_traeger'
  ]::text[]),
  erstellt_am        timestamptz NOT NULL DEFAULT now(),
  erstellt_von       uuid,
  UNIQUE (id, mandant_id),
  FOREIGN KEY (standort_id, mandant_id) REFERENCES standort (id, mandant_id) ON DELETE SET NULL (standort_id),
  -- Ämter werden nie gelöscht, nur zusammengeführt (AmtService hängt die
  -- Vorlage dabei mit um).
  FOREIGN KEY (amt_id, mandant_id) REFERENCES amt (id, mandant_id),
  FOREIGN KEY (erstellt_von, mandant_id) REFERENCES benutzer (id, mandant_id)
);

-- Zwei Vorlagen „Jugendwohngruppe“ wären im Dialog nicht zu unterscheiden.
CREATE UNIQUE INDEX klient_vorlage_bezeichnung_eindeutig ON klient_vorlage (mandant_id, lower(btrim(bezeichnung)));

ALTER TABLE klient_vorlage ENABLE ROW LEVEL SECURITY;
ALTER TABLE klient_vorlage FORCE ROW LEVEL SECURITY;
CREATE POLICY klient_vorlage_isolation ON klient_vorlage
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE ON klient_vorlage FROM zimmerakte_app;
GRANT UPDATE (bezeichnung, standort_id, amt_id, betreuungsstunden, hzl_rhythmus, hzl_auszahlungsart, ku_ab_einzug, zusatzfelder)
  ON klient_vorlage TO zimmerakte_app;

-- Formulare, die nach dem Anlegen als Entwurf an der Akte hängen.
CREATE TABLE klient_vorlage_formular (
  mandant_id  uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE,
  vorlage_id  uuid NOT NULL,
  formular_id uuid NOT NULL,
  position    smallint NOT NULL DEFAULT 1,
  PRIMARY KEY (vorlage_id, formular_id),
  FOREIGN KEY (vorlage_id, mandant_id) REFERENCES klient_vorlage (id, mandant_id) ON DELETE CASCADE,
  FOREIGN KEY (formular_id, mandant_id) REFERENCES formular (id, mandant_id)
);
ALTER TABLE klient_vorlage_formular ENABLE ROW LEVEL SECURITY;
ALTER TABLE klient_vorlage_formular FORCE ROW LEVEL SECURITY;
CREATE POLICY klient_vorlage_formular_isolation ON klient_vorlage_formular
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
-- Der Service ersetzt die Liste als Ganzes (löschen + einfügen).
REVOKE UPDATE ON klient_vorlage_formular FROM zimmerakte_app;

-- --- Recht ------------------------------------------------------------------------
-- klienten.vorlagen-verwalten: Start wie klienten.aemter-verwalten (0102),
-- also die Leitungen. Auswählen darf jede:r, die/der Klient:innen anlegt.
INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt)
SELECT r.mandant_id, r.account_typ_id, 'klienten', 'vorlagen-verwalten', r.scope, r.erlaubt
FROM account_typ_recht r
WHERE r.modul = 'klienten' AND r.aktion = 'aemter-verwalten'
ON CONFLICT (account_typ_id, modul, aktion) DO NOTHING;
