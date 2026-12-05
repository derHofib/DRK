-- Akte exportieren (Konzept klienten-export, 05.12.2026)
--
-- Wer aus einer Akte etwas herausgibt, muss das spaeter belegen koennen
-- (Rechenschaftspflicht Art. 5 Abs. 2 DSGVO, Uebermittlung von Sozialdaten
-- nach § 67d ff. SGB X). Deshalb haelt jede Erzeugung fest: wer, wann,
-- welcher Zeitraum, welche Bereiche, wie viele Eintraege, welches Format und
-- welcher Anlass. Die Datei selbst wird NICHT gespeichert -- anders als der
-- Aktenauszug beim Archivieren (klient_archiv_pdf, 0036), der als Beleg des
-- eingefrorenen Stands bleiben soll. Ein Export ist eine Kopie fuer jemanden
-- draussen; eine zweite Kopie auf dem Server waere nur ein weiterer Ort, an
-- dem die Daten liegen. sha256 genuegt, um eine vorgelegte Datei zuzuordnen.
--
-- Append-only wie das Kassenbuch: ein Protokoll, das man loeschen kann,
-- belegt nichts.

CREATE TABLE klient_export (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id    uuid NOT NULL REFERENCES mandant(id),
  klient_id     uuid NOT NULL,
  -- Beide NULL = ganze Akte.
  von           date,
  bis           date,
  -- Die Bereiche, aus denen etwas exportiert wurde ("tagesberichte",
  -- "kassenbuch" ...), nicht die einzelnen Dokument-Ids: fuer die Frage
  -- "was ging raus" reicht das, und die Liste bleibt lesbar.
  bereiche      text[] NOT NULL CHECK (cardinality(bereiche) > 0),
  anzahl        integer NOT NULL CHECK (anzahl > 0),
  format        text NOT NULL CHECK (format IN ('zip', 'pdf')),
  mit_anhaengen boolean NOT NULL,
  anlass        text NOT NULL CHECK (length(btrim(anlass)) >= 3 AND length(anlass) <= 300),
  sha256        text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  erstellt_von  uuid NOT NULL REFERENCES benutzer(id),
  erstellt_am   timestamptz NOT NULL DEFAULT now(),
  CHECK ((von IS NULL) = (bis IS NULL)),
  CHECK (bis IS NULL OR bis >= von),
  -- Zusammengesetzt (CLAUDE.md Regel 1): sonst koennte eine Zeile mit der
  -- eigenen mandant_id auf die Klient:in eines fremden Traegers zeigen.
  FOREIGN KEY (klient_id, mandant_id) REFERENCES klient (id, mandant_id)
);

CREATE INDEX klient_export_klient_idx ON klient_export (klient_id, erstellt_am DESC);

ALTER TABLE klient_export ENABLE ROW LEVEL SECURITY;
ALTER TABLE klient_export FORCE ROW LEVEL SECURITY;
CREATE POLICY klient_export_isolation ON klient_export
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

REVOKE UPDATE, DELETE ON klient_export FROM zimmerakte_app;

-- Neues Recht klienten.exportieren. Wer heute archivieren darf (Leitungen),
-- bekommt es mit -- Dennis' Vorgabe: Leitungen ja, alle anderen nur, wenn die
-- Leitung es in der Rechtematrix vergibt. ist_vollzugriff hat es ohnehin.
INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt)
SELECT r.mandant_id, r.account_typ_id, 'klienten', 'exportieren', r.scope, r.erlaubt
FROM account_typ_recht r
WHERE r.modul = 'klienten' AND r.aktion = 'archivieren'
ON CONFLICT (account_typ_id, modul, aktion) DO NOTHING;
