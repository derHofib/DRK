-- Organigramm anpassen (Wunsch Dennis, 19.12.2026): "die Informationen
-- auswählen, die mir je Kachel angezeigt werden" und "die Kacheln in einem
-- Raster selbst sortieren".
--
-- Zwei Tabellen, weil die beiden Einstellungen verschiedenen Leuten gehoeren:
--
-- 1. organigramm_kachel_felder -- je PERSON. Was auf einer Kachel steht, ist
--    eine Lesegewohnheit; die Geschaeftsfuehrung will andere Angaben als
--    jemand, der Telefonlisten pflegt. Gleiches Muster wie startseite (0099):
--    eine Zeile je Konto, RLS zusaetzlich auf die eigene benutzer_id. Keine
--    Zeile = die Vorgabe (ORGANIGRAMM_STANDARD_FELDER), so wie bisher.
--
-- 2. organigramm_anordnung -- je TRAEGER. Das Organigramm ist ein
--    gemeinsames Dokument (es wird auch als PDF weitergegeben); zwei
--    Anordnungen desselben Organigramms waeren zwei Wahrheiten. Aendern nur
--    mit organigramm.bearbeiten (Pruefung im Service). Keine Zeile = das
--    automatische Ebenen-Layout wie bisher; "Automatisch anordnen" loescht
--    die Zeile, deshalb DELETE-Recht.
--
-- Beide als jsonb statt einer Zeile je Kachel: gelesen und gespeichert wird
-- immer das Ganze ("Fertig" im Anordnen-Modus), die Form prueft der Server
-- mit zod. Es stehen nur Kennungen und Zahlen darin, keine Personendaten.
-- Die Schluessel der Anordnung sind Kartenschluessel des Baums (p:<uuid>...),
-- bewusst ohne Fremdschluessel: eine geloeschte Position hinterlaesst einen
-- toten Eintrag, der beim naechsten Speichern verschwindet und bis dahin
-- nichts bewirkt.

CREATE TABLE organigramm_kachel_felder (
  benutzer_id     uuid PRIMARY KEY,
  mandant_id      uuid NOT NULL REFERENCES mandant(id),
  felder          jsonb NOT NULL,
  aktualisiert_am timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (benutzer_id, mandant_id) REFERENCES benutzer (id, mandant_id),
  CONSTRAINT organigramm_kachel_felder_liste CHECK (jsonb_typeof(felder) = 'array')
);

ALTER TABLE organigramm_kachel_felder ENABLE ROW LEVEL SECURITY;
ALTER TABLE organigramm_kachel_felder FORCE ROW LEVEL SECURITY;

CREATE POLICY organigramm_kachel_felder_isolation ON organigramm_kachel_felder
  USING (
    mandant_id = current_setting('app.mandant_id', true)::uuid
    AND benutzer_id = current_setting('app.benutzer_id', true)::uuid
  );

REVOKE UPDATE ON organigramm_kachel_felder FROM zimmerakte_app;
GRANT UPDATE (felder, aktualisiert_am) ON organigramm_kachel_felder TO zimmerakte_app;

CREATE TABLE organigramm_anordnung (
  mandant_id       uuid PRIMARY KEY REFERENCES mandant(id),
  plaetze          jsonb NOT NULL,
  aktualisiert_am  timestamptz NOT NULL DEFAULT now(),
  aktualisiert_von uuid NOT NULL,
  FOREIGN KEY (aktualisiert_von, mandant_id) REFERENCES benutzer (id, mandant_id),
  CONSTRAINT organigramm_anordnung_objekt CHECK (jsonb_typeof(plaetze) = 'object')
);

ALTER TABLE organigramm_anordnung ENABLE ROW LEVEL SECURITY;
ALTER TABLE organigramm_anordnung FORCE ROW LEVEL SECURITY;

CREATE POLICY organigramm_anordnung_isolation ON organigramm_anordnung
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

REVOKE UPDATE ON organigramm_anordnung FROM zimmerakte_app;
GRANT UPDATE (plaetze, aktualisiert_am, aktualisiert_von) ON organigramm_anordnung TO zimmerakte_app;
