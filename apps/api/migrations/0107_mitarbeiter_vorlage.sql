-- 0107: Mitarbeiter-Vorlagen (Konzept mitarbeiter-anlage, Stufe 3,
-- freigegeben 13.12.2026).
--
-- Eine Vorlage belegt den Dialog „Neuer Mitarbeiter“ vor: Rang, „Arbeitet
-- an“, Stunden je Woche, Beschaeftigung. Sie ist eine Kopiervorlage, keine
-- Verknuepfung: wer mit ihr angelegt wurde, merkt spaetere Aenderungen an
-- der Vorlage nicht (sonst aenderte ein Klick in „Typen & Listen“ still die
-- Rechte vieler Personen).
--
-- Rang fuer Leitungen: den Rang vergibt sonst nur, wer
-- organigramm.manage-permissions hat (Geschaeftsfuehrung). Je Vorlage kann
-- die Geschaeftsfuehrung erlauben, dass Leitungen die Vorlage SAMT Rang
-- benutzen. Damit das keine Hintertuer wird:
--   * eine Vorlage traegt NIE einen Vollzugriff-Rang (Trigger unten; auch
--     ein spaeter zu Vollzugriff gemachter Typ wird beim Anlegen im Service
--     noch einmal abgelehnt);
--   * „Arbeitet an“ bleibt auf die Einrichtungen beschraenkt, an denen die
--     Leitung selbst laut Rang arbeitet (Pruefung im Service, in derselben
--     Transaktion wie das Anlegen).
-- Eine Vorlage legt keine Aufgaben an; das bleibt bei der Aufgabenregel
-- „Neues Konto“ (0098).
--
-- Gruppenchats aus dem Konzept sind bewusst NICHT dabei: Teilnehmende tragen
-- nur Admins der Gruppe ein (RLS, 0055). Eine Vorlage muesste das umgehen.

-- Zusammengesetzte Fremdschluessel brauchen (id, mandant_id) als UNIQUE.
ALTER TABLE account_typ ADD CONSTRAINT account_typ_id_mandant_uq UNIQUE (id, mandant_id);
ALTER TABLE org_unit ADD CONSTRAINT org_unit_id_mandant_uq UNIQUE (id, mandant_id);

CREATE TABLE mitarbeiter_vorlage (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandant_id         uuid NOT NULL REFERENCES mandant(id),
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  account_typ_id     uuid,
  -- wie_anlegende: die Einrichtungen, an denen die anlegende Person laut Rang
  -- arbeitet; fest: genau einheit_id; keine: ohne Einrichtung.
  arbeitet_an        text NOT NULL DEFAULT 'wie_anlegende' CHECK (arbeitet_an IN ('wie_anlegende', 'fest', 'keine')),
  einheit_id         uuid,
  wochenminuten      integer CHECK (wochenminuten IS NULL OR wochenminuten BETWEEN 0 AND 3600),
  minijob            boolean NOT NULL DEFAULT false,
  jugendlich         boolean NOT NULL DEFAULT false,
  leitung_darf_rang  boolean NOT NULL DEFAULT false,
  -- Ausgeblendet statt geloescht: das Protokoll nennt die Vorlage beim Anlegen.
  aktiv              boolean NOT NULL DEFAULT true,
  erstellt_von       uuid NOT NULL,
  erstellt_am        timestamptz NOT NULL DEFAULT now(),
  geaendert_am       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (account_typ_id, mandant_id) REFERENCES account_typ (id, mandant_id),
  FOREIGN KEY (einheit_id, mandant_id) REFERENCES org_unit (id, mandant_id),
  FOREIGN KEY (erstellt_von, mandant_id) REFERENCES benutzer (id, mandant_id),
  CHECK ((arbeitet_an = 'fest') = (einheit_id IS NOT NULL)),
  -- „Leitung darf den Rang benutzen“ ohne Rang waere ein Schalter ohne Wirkung.
  CHECK (NOT leitung_darf_rang OR account_typ_id IS NOT NULL)
);

-- Gleicher Name zweimal waere im Dialog nicht unterscheidbar.
CREATE UNIQUE INDEX mitarbeiter_vorlage_name_uq ON mitarbeiter_vorlage (mandant_id, lower(btrim(name))) WHERE aktiv;

ALTER TABLE mitarbeiter_vorlage ENABLE ROW LEVEL SECURITY;
ALTER TABLE mitarbeiter_vorlage FORCE ROW LEVEL SECURITY;
CREATE POLICY mitarbeiter_vorlage_isolation ON mitarbeiter_vorlage
  USING (mandant_id = current_setting('app.mandant_id', true)::uuid);

-- Geloescht wird nicht (siehe aktiv); geaendert nur, was die Pflege braucht.
REVOKE UPDATE, DELETE ON mitarbeiter_vorlage FROM zimmerakte_app;
GRANT UPDATE (name, account_typ_id, arbeitet_an, einheit_id, wochenminuten, minijob, jugendlich,
              leitung_darf_rang, aktiv, geaendert_am)
  ON mitarbeiter_vorlage TO zimmerakte_app;

-- Nie Vollzugriff, und eine feste Einheit muss eine Einrichtung sein.
CREATE FUNCTION mitarbeiter_vorlage_pruefen() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.account_typ_id IS NOT NULL
     AND (SELECT ist_vollzugriff FROM account_typ WHERE id = NEW.account_typ_id) THEN
    RAISE EXCEPTION 'Eine Mitarbeiter-Vorlage darf keinen Vollzugriff-Rang tragen.'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.einheit_id IS NOT NULL
     AND (SELECT typ FROM org_unit WHERE id = NEW.einheit_id) IS DISTINCT FROM 'einrichtung' THEN
    RAISE EXCEPTION 'Die feste Einheit einer Mitarbeiter-Vorlage muss eine Einrichtung sein.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER mitarbeiter_vorlage_pruefen
  BEFORE INSERT OR UPDATE ON mitarbeiter_vorlage
  FOR EACH ROW EXECUTE FUNCTION mitarbeiter_vorlage_pruefen();
