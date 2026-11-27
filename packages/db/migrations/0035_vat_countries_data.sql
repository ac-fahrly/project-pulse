-- Spec-Update 25.11.2026, Stufe 4b: Umsatzsteuersätze Polen (2.4), mitgeliefert und als „bitte prüfen“ gekennzeichnet:
-- 23 % Regelsatz, 8 % und 5 % ermäßigt, gültig ab 1.1.2011. Maßgeblich ist das Sitzland des Mandanten (je Projekt umstellbar).
INSERT INTO vat_rate (country, kind, valid_from, rate_pct, checked) VALUES
  ('PL', 'standard', '2011-01-01', 23, false), ('PL', 'reduced', '2011-01-01', 8, false), ('PL', 'reduced2', '2011-01-01', 5, false)
ON CONFLICT DO NOTHING;
