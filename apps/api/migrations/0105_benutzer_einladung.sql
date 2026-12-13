-- Einladungslink statt Initialpasswort (Konzept mitarbeiter-anlage, Stufe 1,
-- freigegeben 13.12.2026).
--
-- Bisher dachte sich die anlegende Leitung ein Passwort aus und gab es
-- weiter: sie kannte es, und niemand zwang zum Aendern. Jetzt entsteht das
-- Konto OHNE Passwort; die Person legt es ueber einen einmaligen Link selbst
-- fest. Gleiches Muster wie Klient-Zugang (0052): "eingeladen" ist kein
-- gespeicherter Zustand, sondern passwort_hash IS NULL (CLAUDE.md Regel 4).
-- Ohne Hash ist kein Login moeglich -- auth.service.ts prueft das
-- ausdruecklich, weil bcrypt.compare mit NULL sonst wirft statt ablehnt.
ALTER TABLE benutzer ALTER COLUMN passwort_hash DROP NOT NULL;
COMMENT ON COLUMN benutzer.passwort_hash IS
  'NULL = eingeladen, Einladung noch nicht angenommen. Ohne Hash ist kein Login moeglich.';

-- Einladungen laufen ueber dieselbe Tabelle wie Passwort-Reset-Links (0025):
-- gleiche Speicherung (nur SHA-256), gleiches Entwerten (eingeloest_am),
-- gleiche Mandantentrennung. Der Zweck trennt, welche Funktion einen Token
-- einloesen darf -- sonst liesse sich ein Reset-Link als Einladung benutzen
-- (und damit die 2FA-Einrichtung beim Annehmen umgehen) oder umgekehrt.
ALTER TABLE benutzer_reset_token
  ADD COLUMN zweck text NOT NULL DEFAULT 'reset' CHECK (zweck IN ('reset', 'einladung'));

-- 2FA beim Annehmen der Einladung verlangen (je Traeger, Standard AN: alle
-- Konten arbeiten mit Sozialdaten). Betrifft nur NEUE Konten; bestehende
-- behalten ihre freiwillige 2FA -- sonst sperrte das Umschalten Menschen aus,
-- die gerade keine Authenticator-App zur Hand haben.
ALTER TABLE mandant ADD COLUMN einladung_2fa_pflicht boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN mandant.einladung_2fa_pflicht IS
  'Neue Konten richten beim Annehmen der Einladung 2FA ein (migrations/0105).';
GRANT UPDATE (einladung_2fa_pflicht) ON mandant TO zimmerakte_app;

-- E-Mail korrigieren, solange die Einladung nicht angenommen ist (Tippfehler
-- beim Anlegen hiess bisher: neues Konto). Spaltenscharf freigegeben, die
-- Schranke selbst steht im Trigger: nach dem Annehmen ist die E-Mail der
-- Anmeldename der Person und aendert sich nicht mehr hinter ihrem Ruecken.
GRANT UPDATE (email) ON benutzer TO zimmerakte_app;

CREATE FUNCTION benutzer_email_nur_eingeladen() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email AND OLD.passwort_hash IS NOT NULL THEN
    RAISE EXCEPTION 'Die E-Mail laesst sich nur aendern, solange die Einladung noch nicht angenommen ist.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER benutzer_email_nur_eingeladen
  BEFORE UPDATE OF email ON benutzer
  FOR EACH ROW EXECUTE FUNCTION benutzer_email_nur_eingeladen();

-- Reset-Links nur noch fuer Reset-Tokens und nur fuer Konten, die schon ein
-- Passwort haben. Ein eingeladenes Konto bekommt "Einladung erneuern" --
-- sonst waere der Reset ein Weg an der 2FA-Pflicht vorbei.
CREATE OR REPLACE FUNCTION passwort_reset_einloesen(p_token_hash text, p_neuer_hash text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_benutzer_id uuid;
BEGIN
  UPDATE benutzer_reset_token t
  SET eingeloest_am = now()
  FROM benutzer b
  WHERE t.token_hash = p_token_hash
    AND t.zweck = 'reset'
    AND t.eingeloest_am IS NULL
    AND t.laeuft_ab_am > now()
    AND b.id = t.benutzer_id
    AND b.passwort_hash IS NOT NULL
  RETURNING t.benutzer_id INTO v_benutzer_id;

  IF v_benutzer_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE benutzer SET passwort_hash = p_neuer_hash WHERE id = v_benutzer_id;
  RETURN true;
END;
$$;

-- Vor dem Annehmen gibt es keinen Tenant-Kontext (die Person hat noch kein
-- Passwort). Dieselbe dokumentierte Ausnahme wie login_lookup (0005) und
-- passwort_reset_einloesen (0025): eng begrenzte SECURITY DEFINER-Funktionen,
-- die nur mit dem Token etwas finden. Die Info-Funktion liefert nur, was die
-- Seite zum Annehmen braucht (wer, bei welchem Traeger, mit welcher Kennung
-- man sich danach anmeldet) -- und nur fuer eine gueltige, offene Einladung.
CREATE FUNCTION einladung_info(p_token_hash text)
RETURNS TABLE (
  name                text,
  email               citext,
  mandant_name        text,
  mandant_slug        text,
  zwei_faktor_pflicht boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT b.name, b.email, m.name, m.slug, m.einladung_2fa_pflicht
  FROM benutzer_reset_token t
  JOIN benutzer b ON b.id = t.benutzer_id
  JOIN mandant m ON m.id = b.mandant_id
  WHERE t.token_hash = p_token_hash
    AND t.zweck = 'einladung'
    AND t.eingeloest_am IS NULL
    AND t.laeuft_ab_am > now()
    AND b.passwort_hash IS NULL
    AND b.aktiv
    AND m.aktiv;
$$;

REVOKE ALL ON FUNCTION einladung_info(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION einladung_info(text) TO zimmerakte_app;

-- Pruefen, verbrauchen und Passwort (plus 2FA) setzen in EINEM Schritt, aus
-- demselben Grund wie in 0025: zwei gleichzeitige Versuche mit demselben
-- Link duerfen nicht beide durchkommen. Den TOTP-Code prueft die Anwendung
-- (otplib) vor dem Aufruf; die Pflicht selbst erzwingt aber diese Funktion,
-- damit ein vergessener Check im Code kein Konto ohne 2FA freischaltet.
CREATE FUNCTION einladung_annehmen(p_token_hash text, p_neuer_hash text, p_totp_secret text, p_totp_schritt bigint)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_benutzer_id uuid;
  v_pflicht boolean;
BEGIN
  SELECT m.einladung_2fa_pflicht INTO v_pflicht
  FROM benutzer_reset_token t
  JOIN benutzer b ON b.id = t.benutzer_id
  JOIN mandant m ON m.id = b.mandant_id
  WHERE t.token_hash = p_token_hash;

  IF v_pflicht AND p_totp_secret IS NULL THEN
    RAISE EXCEPTION 'Dieser Traeger verlangt beim Annehmen der Einladung die Zwei-Faktor-Anmeldung.'
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE benutzer_reset_token t
  SET eingeloest_am = now()
  FROM benutzer b, mandant m
  WHERE t.token_hash = p_token_hash
    AND t.zweck = 'einladung'
    AND t.eingeloest_am IS NULL
    AND t.laeuft_ab_am > now()
    AND b.id = t.benutzer_id
    AND b.passwort_hash IS NULL
    AND b.aktiv
    AND m.id = b.mandant_id
    AND m.aktiv
  RETURNING t.benutzer_id INTO v_benutzer_id;

  IF v_benutzer_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE benutzer
  SET passwort_hash = p_neuer_hash,
      totp_secret = p_totp_secret,
      totp_aktiviert = p_totp_secret IS NOT NULL,
      totp_letzter_schritt = p_totp_schritt
  WHERE id = v_benutzer_id;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION einladung_annehmen(text, text, text, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION einladung_annehmen(text, text, text, bigint) TO zimmerakte_app;
