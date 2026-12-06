-- Eigene Bausteine und PDF-Startvorlagen (Konzept
-- /mnt/project-files/formular-editor-neu/konzept-formular-editor-neu.md,
-- Abschnitte 3.6 und 4.6, Stufe 4; freigegeben von Dennis am 06.12.2026).
--
-- Beides sind KOPIERVORLAGEN, keine Verknuepfungen: Wer einen eigenen
-- Baustein in ein Formular zieht oder einen Export aus einer Startvorlage
-- anlegt, bekommt eine Abschrift. Eine spaetere Aenderung oder das Loeschen
-- der Vorlage wirkt nicht in bestehende Formulare und Exporte. Darum gibt es
-- hier keinen Fremdschluessel von formular/pdf_export auf diese Tabellen --
-- ein veroeffentlichtes Formular darf sich nie still aendern, und die
-- Entscheidung aus PR #51 (kein traegerweites Briefpapier) bleibt bestehen.
--
-- Nicht versioniert (anders als formular_version, pdf_export_version): eine
-- Vorlage erzeugt keinen Nachweis gegenueber einem Amt; was zaehlt, ist die
-- Kopie im Formular bzw. die Exportversion, und die ist append-only.

-- ---------------------------------------------------------------------------
-- Eigene Bausteine (Baukasten im Formular-Editor)
-- ---------------------------------------------------------------------------

CREATE TABLE formular_baustein_eigen (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id   uuid NOT NULL REFERENCES mandant(id),
  name         text NOT NULL CHECK (btrim(name) <> '' AND char_length(name) <= 120),
  -- Ein Baustein wie in formular_version.definition (packages/shared:
  -- Baustein), geprueft mit pruefeDefinition() im Service. Die Groesse ist
  -- hier zusaetzlich begrenzt, damit niemand am Service vorbei die Tabelle
  -- aufblaeht (EIGENER_BAUSTEIN_MAX_ZEICHEN).
  baustein     jsonb NOT NULL CHECK (jsonb_typeof(baustein) = 'object' AND octet_length(baustein::text) <= 400000),
  angelegt_am  timestamptz NOT NULL DEFAULT now(),
  angelegt_von uuid REFERENCES benutzer(id),
  UNIQUE (id, mandant_id)
);

ALTER TABLE formular_baustein_eigen ENABLE ROW LEVEL SECURITY;
ALTER TABLE formular_baustein_eigen FORCE ROW LEVEL SECURITY;
CREATE POLICY formular_baustein_eigen_isolation ON formular_baustein_eigen
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

-- Umbenennen ja; den Inhalt aendert man, indem man ihn neu merkt. So bleibt
-- "was wurde gemerkt" eine einzige Handlung, die man nachvollziehen kann.
REVOKE UPDATE ON formular_baustein_eigen FROM zimmerakte_app;
GRANT UPDATE (name) ON formular_baustein_eigen TO zimmerakte_app;

-- ---------------------------------------------------------------------------
-- PDF-Startvorlagen ("Als Startvorlage merken")
-- ---------------------------------------------------------------------------

CREATE TABLE pdf_startvorlage (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id   uuid NOT NULL REFERENCES mandant(id),
  name         text NOT NULL CHECK (btrim(name) <> '' AND char_length(name) <= 120),
  -- PdfGestaltung ohne alles, was an Feldschluesseln eines Formulars haengt
  -- (pdfStartvorlageAus in packages/shared).
  gestaltung   jsonb NOT NULL CHECK (jsonb_typeof(gestaltung) = 'object'),
  logo_id      uuid,
  -- Nur ein Vermerk ("Hilfeplangespraech › Bericht an das Amt"), keine Verknuepfung.
  kopiert_aus  text,
  angelegt_am  timestamptz NOT NULL DEFAULT now(),
  angelegt_von uuid REFERENCES benutzer(id),
  UNIQUE (id, mandant_id),
  -- Zusammengesetzt (CLAUDE.md Regel 1): sonst koennte eine Vorlage auf das
  -- Logo eines anderen Traegers zeigen. SET NULL nur fuer logo_id: das
  -- Logo darf geloescht werden, solange kein EXPORT es benutzt
  -- (pdf_export_version haelt es fest); eine Vorlage soll das nicht
  -- verhindern, sie verliert dann nur ihr Logo.
  FOREIGN KEY (logo_id, mandant_id) REFERENCES traeger_datei (id, mandant_id) ON DELETE SET NULL (logo_id)
);

ALTER TABLE pdf_startvorlage ENABLE ROW LEVEL SECURITY;
ALTER TABLE pdf_startvorlage FORCE ROW LEVEL SECURITY;
CREATE POLICY pdf_startvorlage_isolation ON pdf_startvorlage
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

-- Umbenennen ja; logo_id nur ueber die Referenzaktion oben (laeuft mit den
-- Rechten des Tabelleneigentuemers).
REVOKE UPDATE ON pdf_startvorlage FROM zimmerakte_app;
GRANT UPDATE (name) ON pdf_startvorlage TO zimmerakte_app;
