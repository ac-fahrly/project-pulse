/**
 * Schutz der Passwort-Anmeldung (Betrieb ohne Demodaten): nach 5 Fehlversuchen je Kennung und Adresse bzw.
 * 20 Fehlversuchen je Adresse ist die Anmeldung 15 Minuten gesperrt. Im Speicher des Servers (ein Prozess).
 */
const WINDOW_MS = 15 * 60_000;
const MAX_PER_LOGIN = 5;
const MAX_PER_IP = 20;

interface Entry {
  count: number;
  since: number;
}

export class LoginThrottle {
  private readonly failures = new Map<string, Entry>();

  constructor(private readonly now: () => number = Date.now) {}

  private keys(ip: string, login: string): [string, number][] {
    return [
      [`l:${ip}|${login.toLowerCase()}`, MAX_PER_LOGIN],
      [`i:${ip}`, MAX_PER_IP],
    ];
  }

  private current(key: string): Entry | null {
    const e = this.failures.get(key);
    if (!e) return null;
    if (this.now() - e.since > WINDOW_MS) {
      this.failures.delete(key);
      return null;
    }
    return e;
  }

  /** Minuten bis zur nächsten Anmeldung, falls gesperrt; sonst null. */
  blockedMinutes(ip: string, login: string): number | null {
    for (const [key, max] of this.keys(ip, login)) {
      const e = this.current(key);
      if (e && e.count >= max) return Math.max(1, Math.ceil((e.since + WINDOW_MS - this.now()) / 60_000));
    }
    return null;
  }

  fail(ip: string, login: string): void {
    for (const [key] of this.keys(ip, login)) {
      const e = this.current(key);
      if (e) e.count += 1;
      else this.failures.set(key, { count: 1, since: this.now() });
    }
  }

  succeed(ip: string, login: string): void {
    this.failures.delete(this.keys(ip, login)[0]![0]);
  }
}
