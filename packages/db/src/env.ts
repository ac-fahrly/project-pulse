import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Lädt die .env im Repo-Wurzelverzeichnis (falls vorhanden), ohne bestehende Variablen zu überschreiben.
 * `ENV_FILE` wählt eine andere Datei (z. B. `.env.live` für den Betrieb ohne Demodaten neben der Entwicklung).
 */
export function loadRootEnv(): void {
  const name = process.env.ENV_FILE || '.env';
  const candidates = [resolve(process.cwd(), name), resolve(process.cwd(), '../..', name)];
  for (const file of candidates) {
    if (existsSync(file)) {
      process.loadEnvFile(file);
      return;
    }
  }
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Umgebungsvariable ${name} fehlt (siehe .env.example).`);
  return value;
}
