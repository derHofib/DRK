-- Startseite "Heute" je Konto (Konzept Dashboard, 06.12.2026, Stufe 1).
--
-- Bisher lagen Auswahl und Anordnung der Kacheln im localStorage des
-- Browsers. Damit fing man auf dem Handy und am zweiten Rechner von vorn an,
-- und Einstellungen je Kachel (Standort, Schwelle, Quellen) liessen sich gar
-- nicht sinnvoll merken. Jetzt eine Zeile je Person.
--
-- Eine Zeile mit jsonb statt einer Zeile je Widget: die Seite wird immer als
-- Ganzes gelesen und als Ganzes gespeichert ("Fertig" im Bearbeiten-Modus),
-- und die Form jedes Eintrags prueft der Server mit zod gegen das
-- Widget-Verzeichnis (packages/shared, WIDGETS). In den Einstellungen stehen
-- nur Kennungen und Zahlen, keine Klientendaten.
--
-- Keine Zeile = es gilt die Vorgabe (STANDARD_STARTSEITE). "Auf Vorgabe
-- zuruecksetzen" loescht die Zeile, deshalb DELETE-Recht.

CREATE TABLE startseite (
  benutzer_id     uuid PRIMARY KEY,
  mandant_id      uuid NOT NULL REFERENCES mandant(id),
  widgets         jsonb NOT NULL,
  aktualisiert_am timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (benutzer_id, mandant_id) REFERENCES benutzer (id, mandant_id),
  CONSTRAINT startseite_widgets_liste CHECK (jsonb_typeof(widgets) = 'array')
);

ALTER TABLE startseite ENABLE ROW LEVEL SECURITY;
ALTER TABLE startseite FORCE ROW LEVEL SECURITY;

-- Zusaetzlich zur Mandantentrennung nur die EIGENE Zeile: die Startseite ist
-- persoenlich, und es gibt keinen fachlichen Grund, die einer anderen Person
-- zu lesen ("Ansehen als ..." in Stufe 4 rechnet die Vorlage, nicht die
-- Seite einer Person). So greift die Regel auch, falls ein spaeterer Service
-- das WHERE benutzer_id vergisst.
CREATE POLICY startseite_isolation ON startseite
  USING (
    mandant_id = current_setting('app.mandant_id', true)::uuid
    AND benutzer_id = current_setting('app.benutzer_id', true)::uuid
  );

-- Geaendert werden nur Inhalt und Zeitstempel; Besitzer und Traeger einer
-- Zeile stehen fest.
REVOKE UPDATE ON startseite FROM zimmerakte_app;
GRANT UPDATE (widgets, aktualisiert_am) ON startseite TO zimmerakte_app;
