-- 0106: Name von Mitarbeitenden aenderbar (Konzept mitarbeiter-anlage, Stufe 2).
--
-- Seit 0025 durfte die App-Rolle an benutzer nur Passwort- und 2FA-Spalten
-- aendern; ein Name liess sich nach dem Anlegen gar nicht mehr korrigieren
-- (Tippfehler, Heirat). Dennis hat am 13.12.2026 zugestimmt, dass die
-- Leitung den Namen aendern darf. Der Verlauf steht im unveraenderlichen
-- audit_log (aktion 'name-aendern' mit vorher/nachher) -- eine eigene
-- Verlaufstabelle waere ein zweiter Ort fuer dieselbe Wahrheit.
--
-- Spaltenscharf wie bisher: nur name kommt dazu, slug-artige Spalten
-- (email ab 0105 nur ueber den Trigger, mandant_id, aktiv getrennt) bleiben
-- unberuehrt.

GRANT UPDATE (name) ON benutzer TO zimmerakte_app;

-- Ein leerer Name wuerde in jeder Liste als Luecke erscheinen; der Server
-- prueft das schon, die Datenbank haelt es auch ohne ihn fest.
ALTER TABLE benutzer
  ADD CONSTRAINT benutzer_name_nicht_leer CHECK (length(btrim(name)) > 0) NOT VALID;
