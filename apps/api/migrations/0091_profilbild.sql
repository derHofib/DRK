-- Profilbilder: eins je Benutzer-Account (selbst hochgeladen) und eins je
-- Klient:in (in der Akte hinterlegt).
--
-- Gespeichert wird NIE das Original, sondern ein serverseitig neu kodiertes,
-- quadratisch zugeschnittenes WebP (common/bild.ts, profilbildAufbereiten).
-- Das Neukodieren entfernt alle Metadaten -- ein Handyfoto traegt sonst
-- GPS-Koordinaten, Geraet und Aufnahmezeit mit, und genau das hat in einer
-- Akte nichts zu suchen.
--
-- Zwei Tabellen statt einer mit "art"-Spalte: so bleiben beide Bezuege echte,
-- zusammengesetzte Fremdschluessel (CLAUDE.md Regel 1), und eine Zeile kann
-- konstruktiv nicht auf einen Benutzer UND einen Klienten zeigen.
--
-- bytea wie standort_grundriss (0051). Ersetzen = loeschen + neu anlegen,
-- deshalb kein UPDATE-Recht.

ALTER TABLE benutzer ADD CONSTRAINT benutzer_id_mandant_uq_profilbild UNIQUE (id, mandant_id);
ALTER TABLE klient ADD CONSTRAINT klient_id_mandant_uq_profilbild UNIQUE (id, mandant_id);

CREATE TABLE benutzer_profilbild (
  benutzer_id  uuid PRIMARY KEY,
  mandant_id   uuid NOT NULL REFERENCES mandant(id),
  inhalt       bytea NOT NULL,
  inhalt_hash  text NOT NULL, -- sha256 hex; die ersten Zeichen sind die "Version" fuer den Browser-Cache
  erstellt_am  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (benutzer_id, mandant_id) REFERENCES benutzer (id, mandant_id)
);

ALTER TABLE benutzer_profilbild ENABLE ROW LEVEL SECURITY;
ALTER TABLE benutzer_profilbild FORCE ROW LEVEL SECURITY;
CREATE POLICY benutzer_profilbild_isolation ON benutzer_profilbild
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE ON benutzer_profilbild FROM zimmerakte_app;

-- einwilligung_bestaetigt_von: wer beim Hochladen bestaetigt hat, dass die
-- Person mit dem Foto in der Akte einverstanden ist. Ein Foto ist ein
-- personenbezogenes Datum, das fuer die Betreuung nicht erforderlich ist --
-- es braucht deshalb eine Einwilligung (Art. 6 Abs. 1 lit. a DSGVO), und
-- die Frage "wer hat das damals geklaert?" muss beantwortbar bleiben.
CREATE TABLE klient_profilbild (
  klient_id                  uuid PRIMARY KEY,
  mandant_id                 uuid NOT NULL REFERENCES mandant(id),
  inhalt                     bytea NOT NULL,
  inhalt_hash                text NOT NULL,
  einwilligung_bestaetigt_von uuid NOT NULL,
  erstellt_am                timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (klient_id, mandant_id) REFERENCES klient (id, mandant_id),
  FOREIGN KEY (einwilligung_bestaetigt_von, mandant_id) REFERENCES benutzer (id, mandant_id)
);

ALTER TABLE klient_profilbild ENABLE ROW LEVEL SECURITY;
ALTER TABLE klient_profilbild FORCE ROW LEVEL SECURITY;
CREATE POLICY klient_profilbild_isolation ON klient_profilbild
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);
REVOKE UPDATE ON klient_profilbild FROM zimmerakte_app;

-- Archivieren oder Anonymisieren macht das Foto unkenntlich, indem es
-- GELOESCHT wird -- nicht verpixelt aufbewahrt. Ein verpixeltes Bild neben
-- dem Original waere keine Unkenntlichmachung, und ein nur verpixelt
-- gespeichertes Bild bringt der Akte nichts, was die Initialen nicht auch
-- leisten. Beim Entarchivieren kommt es deshalb auch nicht zurueck.
--
-- Als Trigger und nicht im Service (CLAUDE.md Regel 5): Archivieren laeuft
-- ueber die API, Anonymisieren auch ueber die Loeschfrist
-- (klient_loeschfrist_anwenden(), 0070) ohne Anfrage und ohne Service-Code.
-- Ein Trigger erwischt jeden Weg. SECURITY DEFINER wie
-- klient_zugang_bei_sperre (0052): die App-Rolle braucht dafuer kein
-- eigenes DELETE-Recht im Kontext der Loeschfrist.
CREATE FUNCTION klient_profilbild_bei_sperre() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (NEW.archiviert_am IS NOT NULL AND OLD.archiviert_am IS NULL)
     OR (NEW.anonymisiert_am IS NOT NULL AND OLD.anonymisiert_am IS NULL) THEN
    DELETE FROM klient_profilbild WHERE klient_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER klient_profilbild_bei_sperre
  AFTER UPDATE OF archiviert_am, anonymisiert_am ON klient
  FOR EACH ROW EXECUTE FUNCTION klient_profilbild_bei_sperre();

-- Zweite Linie: auch ein Upload, der zeitgleich mit dem Archivieren laeuft
-- oder am Service vorbei kommt, landet nicht bei einer gesperrten Akte.
-- FOR SHARE ist der Kern: ein laufendes Archivieren wartet auf diesen Upload
-- (und loescht das Bild dann per Trigger oben), ein Upload, der auf ein
-- laufendes Archivieren wartet, liest danach die neue Zeile und bricht ab.
-- Ohne die Sperre koennten beide aneinander vorbei committen.
CREATE FUNCTION klient_profilbild_nur_offen() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  gesperrt boolean;
BEGIN
  SELECT (archiviert_am IS NOT NULL OR anonymisiert_am IS NOT NULL) INTO gesperrt
  FROM klient WHERE id = NEW.klient_id
  FOR SHARE;
  IF gesperrt THEN
    RAISE EXCEPTION 'Archivierte oder anonymisierte Klient:innen bekommen kein Profilbild.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER klient_profilbild_nur_offen
  BEFORE INSERT ON klient_profilbild
  FOR EACH ROW EXECUTE FUNCTION klient_profilbild_nur_offen();
