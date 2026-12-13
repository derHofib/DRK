-- Rechte, die nichts schalteten, schalten jetzt (Wunsch Dennis 13.12.2026,
-- nach dem neuen Rechte-Editor aus PR #118).
--
-- Der Editor markierte zehn Rechte mit "wirkt noch nicht": keine Stelle im
-- Code fragte sie ab. Acht davon pruefen die Services ab jetzt:
--   klienten.lesen-akte        Akte oeffnen, Aktenauszug laden
--   anwaerter.ansehen          Warteliste sehen und pflegen
--   tagesberichte.anlegen      Berichte schreiben, korrigieren, anhaengen
--   zimmer.belegen             Einzug, Auszug, geplanter Auszug
--   standorte.ansehen          Seite und Steckbrief einer Einrichtung
--   kostenuebernahmen.anlegen  Zusage eintragen und beenden
--   aufgaben.bearbeiten        Aufgaben anlegen, uebernehmen, abhaken
--   chat.kanal-zugriff         Chat ueberhaupt benutzen
-- Dazu zwei, die vorher nur an einer Nebenstelle hingen:
--   klienten.anlegen           jetzt auch das Anlegen selbst (vorher nur
--                              "neues Amt beim Anlegen", 0102)
--   klienten.bearbeiten        jetzt auch Stammdaten und Kontakte (vorher
--                              nur Amt/Aktenzeichen)
--
-- Zwei Rechte hatten keine Funktion dahinter und verschwinden:
-- kassenbuch.freigeben und kostenuebernahmen.genehmigen. Ein Schalter, der
-- nichts schaltet, taeuscht Sicherheit vor. Kommt ein Freigabeweg dazu,
-- kommt das Recht mit ihm.
--
-- WICHTIG fuer den laufenden Betrieb: bis heute durfte jede Person, die eine
-- Akte sehen konnte, all das ohne diese Rechte. Wuerde diese Migration nur
-- den Code scharf schalten, stuenden Mitarbeitende morgen vor gesperrten
-- Knoepfen. Deshalb bekommt jeder Account-Typ die neuen Rechte, der heute
-- schon in derselben Ecke arbeitet (Quelle je Recht unten) -- dasselbe Muster
-- wie 0097 und 0102. Danach entscheidet allein die Leitung im Rechte-Editor.
--
--  * ON CONFLICT DO NOTHING: eine schon vorhandene Zeile bleibt, wie sie ist --
--    auch ein ausdrueckliches erlaubt=false.
--  * Vollzugriff-Typen bekommen nichts; sie brauchen keine Zeilen.
--  * Scope: der haeufigste des Typs (wie der Editor fuer neue Rechte),
--    externe Typen immer 'assigned' (Trigger aus 0041). Der Scope wirkt
--    heute nirgends (rechte.service.ts, hatRecht), er wird nur mitgefuehrt.

CREATE TEMP TABLE typ_scope ON COMMIT DROP AS
SELECT t.id AS account_typ_id, t.mandant_id,
       CASE WHEN t.kategorie = 'extern' THEN 'assigned'
            ELSE COALESCE((SELECT mode() WITHIN GROUP (ORDER BY r.scope)
                           FROM account_typ_recht r WHERE r.account_typ_id = t.id AND r.erlaubt), 'tenant')
       END AS scope
FROM account_typ t
WHERE NOT t.ist_vollzugriff;

-- Typen, die mindestens eines der genannten Rechte erlaubt haben.
CREATE TEMP TABLE recht_quelle (modul text, aktion text, quell_modul text, quell_aktion text) ON COMMIT DROP;
-- quell_aktion NULL = irgendein Recht dieses Moduls.
INSERT INTO recht_quelle VALUES
  -- Wer heute irgendwie an Akten arbeitet, oeffnet sie auch.
  ('klienten', 'lesen-akte', 'klienten', NULL),
  ('klienten', 'lesen-akte', 'tagesberichte', NULL),
  ('klienten', 'lesen-akte', 'verlauf', NULL),
  ('klienten', 'lesen-akte', 'protokolle', NULL),
  ('tagesberichte', 'anlegen', 'tagesberichte', 'ansehen'),
  ('anwaerter', 'ansehen', 'anwaerter', 'entscheiden'),
  ('anwaerter', 'ansehen', 'klienten', 'anlegen'),
  ('zimmer', 'belegen', 'zimmer', 'bearbeiten'),
  ('zimmer', 'belegen', 'klienten', 'anlegen'),
  ('standorte', 'ansehen', 'standorte', NULL),
  ('standorte', 'ansehen', 'zimmer', NULL),
  ('standorte', 'ansehen', 'klienten', NULL),
  ('kostenuebernahmen', 'anlegen', 'kostenuebernahmen', 'ansehen'),
  ('kostenuebernahmen', 'anlegen', 'klienten', 'anlegen'),
  ('klienten', 'anlegen', 'klienten', 'bearbeiten');

INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt)
SELECT DISTINCT ts.mandant_id, ts.account_typ_id, q.modul, q.aktion, ts.scope, true
FROM recht_quelle q
JOIN account_typ_recht r ON r.modul = q.quell_modul AND (q.quell_aktion IS NULL OR r.aktion = q.quell_aktion) AND r.erlaubt
JOIN typ_scope ts ON ts.account_typ_id = r.account_typ_id
ON CONFLICT (account_typ_id, modul, aktion) DO NOTHING;

-- Stammdaten aendern durfte bisher jede Person mit Zugang zur Akte. Deshalb
-- NACH lesen-akte: dessen frisch vergebene Zeilen zaehlen als Quelle mit.
INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt)
SELECT DISTINCT ts.mandant_id, ts.account_typ_id, 'klienten', 'bearbeiten', ts.scope, true
FROM account_typ_recht r
JOIN typ_scope ts ON ts.account_typ_id = r.account_typ_id
WHERE r.modul = 'klienten' AND r.aktion IN ('lesen-akte', 'anlegen') AND r.erlaubt
ON CONFLICT (account_typ_id, modul, aktion) DO NOTHING;

-- Aufgaben abhaken und den Chat nutzen konnte bisher jedes Konto, auch ohne
-- jede Rechte-Zeile (Aufgabenregeln weisen Aufgaben an beliebige Personen
-- zu). Deshalb an alle Typen.
INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt)
SELECT ts.mandant_id, ts.account_typ_id, v.modul, v.aktion, ts.scope, true
FROM typ_scope ts
CROSS JOIN (VALUES ('aufgaben', 'bearbeiten'), ('chat', 'kanal-zugriff')) AS v(modul, aktion)
ON CONFLICT (account_typ_id, modul, aktion) DO NOTHING;

DELETE FROM account_typ_recht
WHERE (modul, aktion) IN (('kassenbuch', 'freigeben'), ('kostenuebernahmen', 'genehmigen'));
DELETE FROM org_position_recht_override
WHERE (modul, aktion) IN (('kassenbuch', 'freigeben'), ('kostenuebernahmen', 'genehmigen'));
DELETE FROM delegation_recht
WHERE (modul, aktion) IN (('kassenbuch', 'freigeben'), ('kostenuebernahmen', 'genehmigen'));
