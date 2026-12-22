-- Anmeldungen enden mit einem neuen Passwort (Sicherheitspruefung 22.12.2026,
-- Konzept Punkt 4). Bisher galt ein Anmelde-Token 8 Stunden, auch nach einem
-- Passwortwechsel oder Zuruecksetzen -- ein gestohlenes Token blieb so lange
-- gueltig, wie die Person sich auch "rettete".
--
-- sitzungen_ab ist kein gespeicherter Zustand (CLAUDE.md Regel 4), sondern
-- eine Schwelle: ein Token, das VOR diesem Zeitpunkt ausgestellt wurde, gilt
-- nicht mehr (AuthGuard/TeilnehmerGuard vergleichen mit "ausgestelltMs" im
-- Token). NULL = keine Schwelle, alle bestehenden Anmeldungen bleiben.
--
-- Millisekunden statt "iat" (volle Sekunden): mit Sekunden ueberlebte ein
-- Token aus derselben Sekunde vor dem Wechsel, oder das neue Token direkt
-- danach galt nicht -- je nachdem, wohin man rundet. clock_timestamp() statt
-- now(): now() ist der Beginn der Transaktion, ein Token aus der Zeit
-- zwischen Beginn und Ende der Aenderung bliebe sonst gueltig.
ALTER TABLE benutzer ADD COLUMN sitzungen_ab timestamptz;
COMMENT ON COLUMN benutzer.sitzungen_ab IS
  'Tokens mit ausgestelltMs davor gelten nicht mehr. Gesetzt per Trigger bei Passwort, 2FA, Aktiv-Wechsel und per "Abmelden" (migrations/0117).';
ALTER TABLE klient_zugang ADD COLUMN sitzungen_ab timestamptz;
COMMENT ON COLUMN klient_zugang.sitzungen_ab IS
  'Wie benutzer.sitzungen_ab, fuer Klient:innen-Zugaenge (migrations/0117).';

-- Gesetzt per Trigger statt in jedem Codepfad: Passwoerter aendern sich auch
-- in SECURITY DEFINER-Funktionen (passwort_reset_einloesen, einladung_annehmen,
-- klient_einladung_einloesen). Ein Trigger kann dabei nicht vergessen werden.
CREATE FUNCTION benutzer_sitzungen_beenden() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.passwort_hash IS DISTINCT FROM OLD.passwort_hash
     OR NEW.totp_aktiviert IS DISTINCT FROM OLD.totp_aktiviert
     OR NEW.aktiv IS DISTINCT FROM OLD.aktiv THEN
    NEW.sitzungen_ab := clock_timestamp();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER benutzer_sitzungen_beenden
  BEFORE UPDATE OF passwort_hash, totp_aktiviert, aktiv ON benutzer
  FOR EACH ROW EXECUTE FUNCTION benutzer_sitzungen_beenden();

CREATE FUNCTION klient_zugang_sitzungen_beenden() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.passwort_hash IS DISTINCT FROM OLD.passwort_hash
     OR NEW.aktiv IS DISTINCT FROM OLD.aktiv THEN
    NEW.sitzungen_ab := clock_timestamp();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER klient_zugang_sitzungen_beenden
  BEFORE UPDATE OF passwort_hash, aktiv ON klient_zugang
  FOR EACH ROW EXECUTE FUNCTION klient_zugang_sitzungen_beenden();

-- "Auf allen Geraeten abmelden" (selbst oder durch eine Leitung, siehe
-- benutzer.service.ts::ueberallAbmelden) setzt die Spalte direkt.
-- Spaltenscharf (CLAUDE.md Regel 3); klient_zugang braucht das nicht.
GRANT UPDATE (sitzungen_ab) ON benutzer TO zimmerakte_app;
