# Cucuri – Website und Betrieb

Cucuri ist eine deutschsprachige Community-Webapp mit einer gemeinsamen Text- und Voice-Lobby. Der Express-Server liefert HTML, CSS und JavaScript direkt aus. Socket.IO vermittelt Chat, Präsenz und WebRTC-Signaling. Mongoose verbindet die Anwendung mit MongoDB.

Die Startseite zeigt ohne gültige Sitzung die Anmeldung. Über „Als Gast fortfahren“ öffnet sich die Vorschau mit einheitlichen Chat-Platzhaltern aus einem eigenen Aktivitätskanal. Anmelden, Registrieren, lokale Sound-Einstellungen, Minispiel und Rechtsseiten sind in der Vorschau verfügbar. Die Zuordnung von Sitzungen zu authentifizierten Mitgliedern erfolgt am Server. [Gastmodus und Klassen-Zugang](docs/guest-mode.md)

Das Admin Center ersetzt das frühere Admin-Panel. Administrationsaktionen werden über die konfigurierte Konto-ID geprüft und protokolliert. [Admin Center](docs/admin-center.md)

## Funktionen

- **Anmeldung und Profile.** Registrierung mit Benutzername und Passwort, gespeicherte Anmeldung, Emoji-Avatar, Namensfarbe und Bio. Profile lassen sich über die Lobby und den Chat öffnen.
- **Chat.** Die Lobby zeigt Online- und Offline-Nutzer. Beim Login lädt der Server bis zu 100 Nachrichten. Moderation umfasst einzelne Nachrichten, den Verlauf, Konten, Namen und Banns.
- **Voice.** Die Browser verbinden sich per WebRTC-Mesh. Auf kleinen Bildschirmen sitzt das Voice-Panel im seitlichen Menü. Es gibt Mikrofonsteuerung, Nur-Zuhören, Sprechanzeige, Status und kurze Feedback-Töne. Taste V startet oder verlässt den Voice-Chat. Taste M schaltet das Mikrofon stumm oder aktiv.
- **Fortschritt.** Das eigene Level steht im Header. Im Profil gibt es XP, Fortschritt und die standardmäßig ausgeschaltete Einstellung „Benutzerlevel anzeigen“. Sie wird im Konto gespeichert und blendet die Level anderer Nutzer im Chat und in der Lobby ein. Ein Levelaufstieg erscheint als gekennzeichnete Systemmeldung im Chat und löst den bestehenden UI-Erfolgston einmal aus. [XP-Regeln und Test-Reset](docs/passive-xp.md)
- **Weitere Seiten.** Jugendwort der 8c unter /Jugendwort/, eigenständiges Canvas-Minispiel unter /spiel.html sowie Impressum und Datenschutz im Seitenfuß. [Abstimmung und Archiv](docs/jugendwort-8c.md)

## Schnittstellen

| Bereich | Aktive Ein- und Ausgaben |
| --- | --- |
| Konto | register, login, loginWithToken, logout, getProfile, saveProfile und setLevelVisibility. Nach Authentifizierung folgen loginSuccess, loadHistory, updateUserList, profileData, levelVisibility und xpUpdate. guestSession beendet den Mitgliederzustand. |
| Gastaktivität | guestActivity liefert einen vorab serverseitig bestimmten Platzhalterwert. Gäste werden weder in die Lobby aufgenommen noch in die XP-Zählung einbezogen. |
| Chat | chatMessage sendet und empfängt Benutzernachrichten. chatNotice liefert typisierte Servermeldungen. Administrationsaktionen können Verlauf und einzelne Einträge löschen. |
| Voice | getVoiceRooms, joinVoiceRoom, leaveVoiceRoom, voicePeers, voicePresence, voiceMuteState sowie offer, answer und iceCandidate. Signaling wird zwischen angemeldeten Teilnehmern im selben Raum weitergeleitet. |
| Administration | adminToggleBan, adminRenameUser, adminDeleteUser, adminClearChat, adminDeleteMessage und adminXp. adminXp akzeptiert set, add oder remove als Aktion. |
| Jugendwort | GET /api/jugendwort und GET/PUT /api/jugendwort/ballot erfordern ein gültiges Bearer-Sitzungstoken. Das Endergebnis ist nach Fristablauf für angemeldete Konten verfügbar. |

Der Standard-Voice-Raum heißt „Lobby“. Auf localhost oder HTTPS kann der Browser auf ein Mikrofon zugreifen. Der Server liefert die ICE-Konfiguration bei Bedarf an angemeldete Mitglieder aus. In restriktiven Netzwerken hängt die Verfügbarkeit vom STUN-/TURN-Dienst und vom Netz ab. Der Socket-Server verarbeitet das Signaling. Er zeichnet das Audio nicht auf.

## Datenhaltung

| Modell | Inhalt |
| --- | --- |
| User | Benutzername, Passwort-Hash, Bannstatus, Prüfabdruck und Ablauf der Sitzung, Avatar, Namensfarbe, Bio, XP, Zeitpunkt der letzten Chat-XP, ausstehende Levelmeldungen und Anzeigeeinstellung |
| jugendwort_events | Abstimmungs-ID, Frist, Stimmen anhand der Benutzer-ID und Abschlusszeitpunkt |
| Message | Benutzername, Text, Zeit, Avatar und Namensfarbe zum Sendezeitpunkt oder Typ, betroffener Name, Level und Zeit einer Levelmeldung |
| VoiceRoom | Name, Ersteller, Erstellungsdatum und Markierung des Standardraums |

Aktive Socket-Sitzungen, Voice-Teilnehmer und Rate-Limits liegen im Prozessspeicher. Der Browser speichert eine gemerkte Anmeldung dauerhaft und eine ungemerkte Anmeldung für Navigation im selben Tab. Klangpräferenzen liegen lokal im Browser. Klangregler betreffen Master, UI, Benachrichtigungen und Voice-Feedback. Vorhandene XP bleiben bestehen. Historische Datenbestände sind separat dokumentiert. [Datenbank-Altbestände](docs/database-legacy.md)

## Dateien und Betrieb

- **server.js** enthält HTTP-Routen, Datenmodelle, Socket-Handler, Authentifizierung und Fortschrittsregeln.
- **public/index.html**, **public/script.js** und **public/style.css** bilden die Hauptoberfläche. **public/colors.css** enthält die gemeinsam verwendeten Gaming-Yellow-Tokens. [Design-Spezifikation](docs/Design%20-%20Yellow.md)
- **public/Jugendwort/**, **public/spiel.html** sowie die Rechtsseiten sind separat aufrufbar. Die WAV-Dateien liegen unter **public/audio/**.
- **render.yaml** definiert den Render-Dienst und den Branch production. Der HTTP-Healthcheck ist `/healthz`. Die Konfiguration für Betrieb, Admin-ID und optionalen TURN steht im Sicherheitsbericht. [Render-Setup](docs/render-setup.md) · [Sicherheit und Release](docs/security-stability.md)
- **test/community.test.js** testet die zentralen Community-Abläufe gegen eine isolierte lokale MongoDB. [Lokaler Start](README.md)
