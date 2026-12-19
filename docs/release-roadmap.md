# Cucuri 2.0.0 · Release-Roadmap

Stand 19. Dezember 2026. **NO-GO für Produktion.** Jeder externe Schritt benötigt die für ihn dokumentierte Freigabe. [Readiness-Matrix](release-readiness-matrix.md)

## 9B · Lokale Vorbereitung und Altbestand

- 9B.1 härtete Authentifizierung und Kontolöschung und erprobte die Wiederherstellung lokal. 9B.2 verifizierte den neuen Atlas-Testcluster und die synthetische Vorschau auf Port 3002. Port 3001 verwendet ein getrenntes Loopback-Replica-Set.
- 9B.3 bereitet den Start auf einer leeren Datenbank, Divos ID-gebundenen Bootstrap, manuelle Kontofreigabe, die einmalig freigeschaltete 8c-Abstimmung und die geschützte Staging-Konfiguration vor.
- Parallel den Zugriff auf das alte Atlas-Konto wiederherstellen, offengelegte Zugangsdaten widerrufen, den Vorfall bewerten und mit einer verantwortlichen erwachsenen Person den Umgang mit alten Klassendaten und Alt-Backups freigeben. [Blocker](release-blockers.md)

## 9C · GitHub und geschütztes Online-Staging

1. Freigabe für Commit und Push des Review-Branches einholen. Auto-Deploy am bestehenden Render-Dienst absichern. PR und Schutzregeln einrichten. CI inklusive Secret-Scan und Dateimanifest am dokumentierten Commit-SHA vollständig bestehen lassen.
2. Freigabe für separates Render Free und den synthetischen Atlas-Namespace einholen. Geschützten Dienst mit eigenem Datenbankkonto, regionaler Netzgrenze, HTTPS und Auto-Deploy aus bereitstellen. Auf dem geprüften SHA die externe Browser-, Geräte-, Netz- und TURN-Matrix abnehmen. [Online-Staging](online-staging.md)

Phase 9B.4 hat Review-Branch, CI-Ausführung und ein separates kostenfreies Online-Staging freigegeben. Die Einrichtung nutzt ausschließlich `cucuri_online_staging` mit `cucuri_staging_app`. Für Atlas-Benutzer, Netzliste, Render-Kontingent und Secrets gelten die manuellen Schritte in der Staging-Anleitung. Produktion bleibt gesperrt.

## 9D · Frischen Produktionsstart vorbereiten

1. Die Altbestands-, Datenschutz- und Sicherheitsblocker schließen. Neues, leeres Produktionsziel festlegen und dessen Netzschutz, minimale Rolle und Wiederherstellung verifizieren.
2. Den separaten Bootstrap nach Freigabe durchführen. Divos neu erzeugte ID verifizieren. Den 2.0-Kandidaten nach Freigabe mit geschlossener Registrierung und initialisierten Indizes prüfen. Die XP-Migration für alte Konten entfällt, da alle Mitglieder mit neuen Konten auf Level 1 starten.
3. Betriebsfenster, Backups, kompatiblen 2.0-Rückfallstand sowie die zuständigen Personen für Freigabe, Moderation und Wiederherstellung festlegen.

## 10 · Freigabe und Rückfall

1. Den freigegebenen SHA manuell bereitstellen. Health, Zugriffsgrenzen, Divos Admin Center und Fachabläufe überprüfen. Erst nach Freigabe die Registrierung auf manuelle Kontofreigabe stellen.
2. Nach ausdrücklicher Veröffentlichungsfreigabe die Jugendwort-Abstimmung einmalig im Admin Center starten. Die persistente siebentägige Frist kontrollieren.
3. Bei einem Stopp Registrierung schließen, Schreibvorgänge sichern und den geprüften 2.0-SHA mit kompatiblem Schema verwenden. Eine genehmigte Restore-Probe dient als Grundlage für eine Wiederherstellung. [Release-Runbook](release-2.0.0.md)
