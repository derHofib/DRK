-- Zimmer-Vorlagen (Konzept „Neues Zimmer“ 13.12.2026, Stufe 3).
--
-- Eine Vorlage fuellt den Dialog „Neues Zimmer“ vor: Art, Plaetze, Flaeche,
-- Barrierefreiheit, Schluesselzahl, Merkmale und Inventar. Sie ist reine
-- Ausfuellhilfe -- ein Zimmer merkt sich keine Vorlage (nur das Audit-Log
-- nennt sie), denn spaeter geaenderte Vorlagen duerfen bestehende Zimmer
-- nicht still mitaendern. Deshalb darf eine Vorlage auch jederzeit geloescht
-- werden. Vorlagen machen keine Aufgaben (Konzept, anders als bei
-- Klient:innen). Startbestand leer (Konzept, offene Frage 7).
--
-- Keine Wohnung als Vorlage: Wohnungen haben eigene Anschrift, Zaehler und
-- Miete -- genau das, was sich nicht vorbelegen laesst.

CREATE TABLE zimmer_vorlage (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id         uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE,
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  art                text NOT NULL DEFAULT 'zimmer' CHECK (art IN ('zimmer', 'appartement')),
  kapazitaet         integer NOT NULL DEFAULT 1 CHECK (kapazitaet BETWEEN 1 AND 12),
  flaeche_qm         numeric(6, 1) CHECK (flaeche_qm > 0),
  barrierefreiheit   text CHECK (barrierefreiheit IN ('barrierefrei', 'teilweise', 'nicht')),
  schluessel_anzahl  integer CHECK (schluessel_anzahl BETWEEN 0 AND 99),
  reihenfolge        integer NOT NULL DEFAULT 0,
  erstellt_am        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, mandant_id)
);
CREATE UNIQUE INDEX zimmer_vorlage_name_je_mandant ON zimmer_vorlage (mandant_id, lower(btrim(name)));

ALTER TABLE zimmer_vorlage ENABLE ROW LEVEL SECURITY;
ALTER TABLE zimmer_vorlage FORCE ROW LEVEL SECURITY;
CREATE POLICY zimmer_vorlage_isolation ON zimmer_vorlage
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

REVOKE UPDATE ON zimmer_vorlage FROM zimmerakte_app;
GRANT UPDATE (name, art, kapazitaet, flaeche_qm, barrierefreiheit, schluessel_anzahl, reihenfolge) ON zimmer_vorlage TO zimmerakte_app;

-- Merkmale der Vorlage: zusammengesetzte Fremdschluessel auf beide Seiten
-- (Regel 1). Ein Merkmal, das an einer Vorlage haengt, laesst sich wie eines
-- an einem Zimmer nur ausblenden (FK ohne CASCADE).
CREATE TABLE zimmer_vorlage_merkmal (
  mandant_id  uuid NOT NULL REFERENCES mandant(id),
  vorlage_id  uuid NOT NULL,
  merkmal_id  uuid NOT NULL,
  PRIMARY KEY (vorlage_id, merkmal_id),
  FOREIGN KEY (vorlage_id, mandant_id) REFERENCES zimmer_vorlage (id, mandant_id) ON DELETE CASCADE,
  FOREIGN KEY (merkmal_id, mandant_id) REFERENCES zimmer_merkmal (id, mandant_id)
);
CREATE INDEX zimmer_vorlage_merkmal_merkmal ON zimmer_vorlage_merkmal (merkmal_id);
ALTER TABLE zimmer_vorlage_merkmal ENABLE ROW LEVEL SECURITY;
ALTER TABLE zimmer_vorlage_merkmal FORCE ROW LEVEL SECURITY;
CREATE POLICY zimmer_vorlage_merkmal_isolation ON zimmer_vorlage_merkmal
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE ON zimmer_vorlage_merkmal FROM zimmerakte_app;

-- Inventar der Vorlage: beim Speichern ganz ersetzt (kein Verlauf noetig,
-- die Vorlage ist kein Nachweis -- das echte Inventar am Zimmer schon).
CREATE TABLE zimmer_vorlage_inventar (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id   uuid NOT NULL REFERENCES mandant(id),
  vorlage_id   uuid NOT NULL,
  bezeichnung  text NOT NULL CHECK (length(btrim(bezeichnung)) BETWEEN 1 AND 80),
  anzahl       integer NOT NULL DEFAULT 1 CHECK (anzahl BETWEEN 1 AND 999),
  zustand      text NOT NULL DEFAULT 'gut' CHECK (zustand IN ('neu', 'gut', 'gebraucht', 'beschaedigt')),
  reihenfolge  integer NOT NULL DEFAULT 0,
  FOREIGN KEY (vorlage_id, mandant_id) REFERENCES zimmer_vorlage (id, mandant_id) ON DELETE CASCADE
);
CREATE INDEX zimmer_vorlage_inventar_vorlage ON zimmer_vorlage_inventar (vorlage_id);
ALTER TABLE zimmer_vorlage_inventar ENABLE ROW LEVEL SECURITY;
ALTER TABLE zimmer_vorlage_inventar FORCE ROW LEVEL SECURITY;
CREATE POLICY zimmer_vorlage_inventar_isolation ON zimmer_vorlage_inventar
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE ON zimmer_vorlage_inventar FROM zimmerakte_app;
