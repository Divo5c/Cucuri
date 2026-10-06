# Cucuri — Website-Dokumentation

> Stand: Oktober 2026 · Diese Datei beschreibt **alles**, was die Website bietet: Features, Architektur, Datenmodelle, Socket-Events, Sicherheit und Betrieb.

**Cucuri** ist eine Chat-Plattform („Chat-App für die Schule") mit Live-Voice-Chat, einer begehbaren **2D-Stadt** mit Raum-Voice, einem kleinen **Spiel-System** (Jobs, Coins, Ränge) sowie Admin-Werkzeugen. Die Oberflächensprache ist Deutsch.

---

## Inhaltsverzeichnis

1. [Überblick](#1-überblick)
2. [Features im Detail](#2-features-im-detail)
   - [Account & Profil](#21-account--profil)
   - [Chat](#22-chat)
   - [Voice-Chat (Lobby)](#23-voice-chat-lobby)
   - [Die 2D-Stadt (Welt)](#24-die-2d-stadt-welt)
   - [Welt-Voice & Öffentlich-Voice](#25-welt-voice--öffentlich-voice)
   - [Jobs, Coins, XP & Ränge](#26-jobs-coins-xp--ränge)
   - [Shops & Inventar](#27-shops--inventar)
   - [Stadt-Projekte (Rathaus)](#28-stadt-projekte-rathaus)
   - [Rangliste](#29-rangliste)
   - [Jugendwort-Abstimmung](#210-jugendwort-abstimmung)
   - [Spiele-Menü & Downloads](#211-spiele-menü--downloads)
   - [Sounds](#212-sounds)
   - [Admin-Panel](#213-admin-panel)
3. [Technische Architektur](#3-technische-architektur)
   - [Stack & Ordnerstruktur](#31-stack--ordnerstruktur)
   - [Datenmodelle (MongoDB)](#32-datenmodelle-mongodb)
   - [Socket-Events (Referenz)](#33-socket-events-referenz)
   - [Voice-Technik (WebRTC)](#34-voice-technik-webrtc)
   - [Welt-Karte (Koordinaten)](#35-welt-karte-koordinaten)
4. [Sicherheit](#4-sicherheit)
5. [Betrieb & Deployment](#5-betrieb--deployment)
6. [Lokale Entwicklung](#6-lokale-entwicklung)
7. [Debug-Helfer & bekannte Grenzen](#7-debug-helfer--bekannte-grenzen)

---

## 1. Überblick

| Bereich | Was es ist |
| --- | --- |
| **Chat** | Globaler Chat mit Verlauf (100 Nachrichten), Avataren, Farben, Admin-Badges |
| **Lobby** | Online-/Offline-Liste mit Profil-Klick, Rang-Badges, Bann-Markierung |
| **Voice** | WebRTC-Mesh: öffentliche „Lobby" + raumbasierter Welt-Voice in der Stadt |
| **Welt** | Begehbare Stadt (Canvas 1600×1000) mit 7 betretbaren Gebäuden, Räumen, Park, Brunnen |
| **Spiel** | Jobs mit Coins + XP, Metall-Ränge (Bronze → Diamant), Rangliste, Stadt-Projekte |
| **Admin** | Bann, Umbenennen, Chat-Lösung, Economy-/XP-Verwaltung (nur „Divo") |

Alles läuft über **einen Node.js-Prozess** (`server.js`): Express (statische Dateien) + Socket.IO (Chat, Welt, Economy) + Mongoose (MongoDB Atlas). Voice ist reines Browser-WebRTC (Peer-to-Peer-Mesh), der Server vermittelt nur die Verbindungsaufbau-Nachrichten.

---

## 2. Features im Detail

### 2.1 Account & Profil

- **Registrieren/Einloggen** per Socket.IO. Passwörter werden mit **bcrypt (Cost 12)** gehasht; alte Klartext-Accounts werden beim ersten erfolgreichen Login automatisch migriert.
- **„Dieses Gerät merken"**: zufälliger 64-Zeichen-Token (`crypto.randomBytes`), gespeichert in `localStorage` (`cucuri_session`). Beim Seitenaufruf automatischer Token-Login; bei Logout wird der Token ungültig.
- **Profil-Modal** (Klick auf einen Namen im Chat oder in der Lobby):
  - Avatar aus 12 Emoji, Namenfarbe aus 8 Farben (Whitelist, serverseitig geprüft)
  - Bio (max. 160 Zeichen)
  - **Fortschritt**: Rang-Badge, Level, XP-Balken, nächster Rang
  - **Sound-Einstellungen**: Master, UI, Benachrichtigungen, Voice, World, Ambient (Regler + Schalter)
- **Ränge sperren**: Gebannte User erhalten im Chat/Profil ein rotes „Gebannt"-Badge und können weder Chat noch Voice noch Welt nutzen.

### 2.2 Chat

- Nachrichten mit Zeitstempel (de-DE), Avatar, Farbe; Admins erhalten ein „Admin"-Badge.
- Verlauf: die letzten 100 Nachrichten werden beim Login geladen (ältere automatisch gelöscht).
- **Anti-Spam**: 8× dieselbe Nachricht in 2 Minuten → 2 Minuten Chat- **und** Voice-Sperre (`tempBans`), Systemnachricht informiert.
- Chat-Bubbles erscheinen zusätzlich über dem eigenen Charakter in der Welt.

### 2.3 Voice-Chat (Lobby)

- **Öffentlicher Voice-Raum „Lobby"** (in MongoDB persistiert, weitere Räume sind modelliert).
- WebRTC-Mesh: jedes Mitglied verbindet sich direkt mit jedem; der Server verteilt nur `offer`/`answer`/`iceCandidate`.
- **Mikrofon** wird nach dem Login automatisch angefragt (`ensureMic`); ohne Mikrofon (z. B. HTTP auf dem Handy) ist **Nur-Zuhören** möglich.
- Buttons: **Beitreten/Verlassen** (Taste `V` außerhalb der Welt), **Mikro stumm** (Taste `M`), Verbindungsstatus mit Sprechanzeige (Lautstärke-Analyse pro Stream).
- Beim Spam-Bann werden User automatisch aus dem Voice geworfen.

### 2.4 Die 2D-Stadt (Welt)

Die Welt ist eine Canvas-Zeichnung (Koordinatenraum **1600×1000**) mit Kamera-Verfolgung, Zoom, HiDPI-Rendering und statischen Layern pro Zone (gecacht). Bewegung per **WASD/Pfeiltasten** (Desktop) oder **virtuellem Joystick** (Touch). Interagieren per **E** bzw. Interact-Button (mobil).

**Stadtplan (Zone `city` — draußen):**
- Hauptstraße (Ost-West), Mittelstraße, Oststraße zum Park; **Brunnen** auf dem Plaza-Kreuz (Spawn-Punkt 820/610)
- **Nord-Reihe**: Rathaus, Post, Gaming-Halle, Chill-Lounge
- **Süd-Reihe**: Mini-Markt, Café (Baustelle, bis die Stadt es baut — siehe 2.8), Villa
- **Park** im Süd-Ost: Teich, Bäume, Blumen, Sitzbänke

**Betretbare Gebäude** — jedes ist eine eigene **Zone** (eigenes Koordinaten-Rechteck, eigener statischer Layer, eigene Kollision). Der Zonen-Wechsel passiert **nur** über Tür-Interactables (`E` vor der Tür; leuchtende Türkmarkten zeigen die Eingänge):

| Gebäude | Zone | Raum (Voice-Gruppe) | Inhalt |
| --- | --- | --- | --- |
| Rathaus | `cityhall` | `cityhall` | Theke (Stadt-Projekte + Rangliste), Stadtwappen-Banner, Säulen, schwarzes Brett |
| Post | `post` | `post` | **Job-Terminal**, Paketregale, Briefkästen, Paketstapel |
| Gaming-Halle | `gaming` | `gaming` | **LAN-Party**: langer Tisch mit 3 PC-Setups (je eigene LED-Farbe), Xbox-Ecke (großer TV + Konsole), Switch-Ecke (Dock mit Joy-Cons), 2 Arcade-Automaten — **an jedem Gerät sitzbar**, LED-Streifen an allen Wänden, Pflanzen |
| Chill-Lounge | `chill` | `chill` | Sofa (3 Sitzplätze), Couchtisch, Lichterkette, Bücherregal, Stehlampe, Pflanzen |
| Mini-Markt | `shop` | `shop` | Theke (Shop), gefüllte Regale, Kasse, Korb-Stapel |
| Café | `cafe` | `cafe` | Tresen (Shop), Espressomaschine, Menütafel, Kuchenglocke, Hängelampen, Tische mit Stühlen — erst nach Bau |
| Villa | `villa` | `villa_living` + `villa_studio` | Wohnzimmer (Sofa, TV + Konsole, Bild, Stehlampe) **und** Studio (Mischpult mit Details, Boxen, LED-Streifen, Akustik-Paneele, Kopfhörer-Ständer, DJ-Hocker), verbunden durch einen Durchgang |

**Wichtige Eigenschaften:**
- **Raum = Voice-Gruppe** (siehe 2.5). In der Villa trennt eine Wand mit Durchgang zwei Räume — laufend wechselt man die Voice-Gruppe.
- Kollision: Fassaden, Brunnen, Teich, Möbel (Theken, Regale, LAN-Tisch, TV-Racks, Trennwand) blockieren; Deko (Bäume, Blumen, Teppiche, Büsche) nicht.
- **Anti-Feststecken:** Nach jedem Teleport (Tür), nach dem Spielstand-Laden und periodisch prüft der Client, ob die Position in einer Wand/Möbel liegt — dann wird spiralförmig ein freier Nachbarpunkt gesucht.
- **Sitzen**: Gaming-Stühle an jedem PC-Setup, Sitzsäcke an Xbox/Switch, Sofas, Stühle, Hocker, Parkbänke (`E` = Hinsetzen/Aufstehen, belegte Plätze sind blockiert).
- **Chat-Bubbles** über den Charakteren; Nametags mit Avatar, Name, **Rang-Badge** und Sprech-Ring.
- Position wird beim Verlassen gespeichert (`lastWorldPos`) und beim nächsten Betritt wiederhergestellt (ungültige alte Koordinaten → Safe-Spawn am Brunnen).
- Die Welt ist für **alle eingeloggten User** offen (`PUBLIC_WORLD_ENABLED = true` in `server.js`; auf `false` setzen, um wieder „Coming Soon" für alle außer Divo anzuzeigen).

**Performance (bewusst klebrig gehalten):**
- Nur die aktuelle Zone wird gezeichnet; statische Layer werden gecacht, der Cache ist auf **3 Zonen** gedeckelt (RAM-Budget).
- Alle Details (LED-Streifen, Lampen-Glow, Lichterketten) liegen in der **statischen Ebene** und werden einmal pro Zonen-Wechsel gezeichnet — die pro-Frame-Kosten bleiben niedrig (Spieler + Marker).
- **Low-End-Erkennung**: Geräte mit ≤ 4 GB RAM oder ≤ 4 CPU-Kernen rendern die Statik in 1,5× statt 2× Auflösung und mit DPR-Limit 1,5 — spürbar weniger Speicher/Last auf Handys und alten Laptops.
- In verdeckten/hintergrundigen Fenstern pausiert der Browser `requestAnimationFrame`; ein Fallback-Ticker (250 ms) hält Status, Interact-Prompt und Cache-Rebuilds trotzdem am Laufen.

### 2.5 Welt-Voice & Öffentlich-Voice

Der Voice-Chat in der Welt hat **zwei Modi** (ein Modus aktiv zur Zeit), umschaltbar per Button **„🎙 Welt-Voice"** im Welt-Kopf oder Taste **`V`** in der Welt. Die Wahl wird in `localStorage` (`cucuri_voice_mode`) gemerkt.

| | 🎙 **Welt-Voice (Standard)** | 🔊 **Öffentlich (Lobby)** |
| --- | --- | --- |
| Wer hört wen? | Alle im **selben Raum** (z. B. alle in der Gaming-Halle); **draußen** zusätzlich nur in **Distanznähe** (verbinden ≤ 260 px, trennen > 330 px mit Hysterese) | Alle in der öffentlichen Lobby, unabhängig vom Standort |
| Mikro nötig? | Nein — ohne Mikro wird eine Empfangs-Spur verhandelt (**nur Zuhören**) | Nein — Nur-Zuhören-Fallback wie in der Lobby |
| Wechsel nach… | — | „Welt-Voice deaktivieren" → automatisch in die Lobby |

Technik: ein separates WebRTC-Mesh für Welt-Peers (`worldOffer`/`worldAnswer`/`worldIce`), mit deterministischem Initiator (kleinere `socket.id` bietet an → kein Glare). World-Präsenz ist **unabhängig** vom Voice-Modus — man kann auch ohne Mikrofon in der Stadt erscheinen. Beim Server-Reconnect wird der Modus automatisch wiederhergestellt.

### 2.6 Jobs, Coins, XP & Ränge

**Jobs** (Job-Terminal in der Post, `E` am Terminal):

| Job | Rang nötig | Belohnung | Ziel |
| --- | --- | --- | --- |
| **Paketbote** | Bronze | 40 🪙 + 30 XP | Pakete zur Post-Theke, Markt-Theke oder zu Zielen draußen bringen |
| **Stadtgärtner** | Silber | 55 🪙 + 40 XP | Pflegeeinsätze im Park/Plaza |
| **Techniker** | Gold | 75 🪙 + 55 XP | TVs in der Gaming-Halle, Mischpult im Studio reparieren |
| **Barista** | Gold (+ Café gebaut) | 80 🪙 + 60 XP | An Tresen/Tischen des Cafés servieren |
| **DJ** | Platin | 100 🪙 + 80 XP | Am Mischpult/Boxen im Studio auflegen |

Ablauf: Auftrag starten → zufälliges Ziel aus der Job-Liste (Marker auf der Karte, nur in der Ziel-Zone sichtbar) → hinlaufen → `E` = Abgeben. Der Server prüft **Minimaldauer (5 s, Anti-Cheat)**, Zone, Raum und Distanz (≤ 160 px) und zahlt genau einmal aus. Nur ein Job gleichzeitig; **Abbrechen** jederzeit im Job-Modal. Jobs überleben Reloads (Restore über „Auftrag ansehen") und bleiben bei Server-Neustart einfach weg (RAM).

**Coins** (Start: 100): verdient durch Jobs oder Admin; ausgegeben in Shops und Stadt-Projekten. Kontostand als **Coin-Pill** im Header (Klick = Geldbörse/Inventar).

**XP & Ränge (Metall):** 150 XP = 1 Level. XP gibt es (aktuell) ausschließlich über Jobs.

| Rang | ab Level | Farbe | schaltet frei |
| --- | --- | --- | --- |
| 🥉 Bronze | 1 | `#e8a06b` | Paketbote |
| 🥈 Silber | 5 | `#c9d1d9` | Stadtgärtner |
| 🥇 Gold | 10 | `#ffd166` | Techniker, Barista |
| 💠 Platin | 15 | `#7dd3fc` | DJ |
| 💎 Diamant | 20 | `#b9f2ff` | (höchster Rang) |

Rang-Badges erscheinen: **über dem Charakter** in der Welt, in der **Lobby-Liste**, im **Voice-Panel**, im **Profil** (mit XP-Balken) und als **Rang-Pill** im Header (Klick = eigenes Profil). Level-Ups erzeugen einen Hinweis + Sound.

### 2.7 Shops & Inventar

Drei Shops (server-autoritative Preise — der Client kann nichts manipulieren):

| Shop | Wo | Items |
| --- | --- | --- |
| **Mini-Markt** | Markt-Theke (`E`) | Snack 20 🪙, Werkzeug 40 🪙, Deko-Blume 60 🪙 |
| **Café** | Café-Tresen (`E`, erst nach Bau) | Kuchen 25 🪙, Kakao 20 🪙 |
| Kühlschrank | (im Server definiert, derzeit kein Zugangspunkt) | Wasser 10 🪙, Kaffee 15 🪙 |

Gekaufte Items landen im **Inventar** (Geldbörse im Header, Mengen-Anzeige). Der Server validiert Beträge (`isValidAmount`) und Kontostand atomar (`findOneAndUpdate` mit `coins >= price`).

### 2.8 Stadt-Projekte (Rathaus)

Im **Rathaus** (`E` an der Theke) sammelt die Community Coins für gemeinsame Gebäude:

- Aktuelles Projekt: **Café** (500 🪙). Beiträge in 10/25/50-🪙-Schritten, Fortschrittsbalken mit eigenem Anteil.
- Erreicht das Total das Ziel, wird das Projekt `completed`, alle Clients erhalten `buildingUpdate`: die **Baustellen-Fassade** wird zum fertigen Gebäude, der Café-Eingang und der Café-Shop werden freigeschaltet, der Barista-Job wird verfügbar.
- Der Projekt-Status liegt in **MongoDB** (`CityState`) und überlebt Server-Neustarts.
- Grafik/Gebäude-Definitionen liegen im Client (`WORLD.buildings`/Interactables); der Server verwaltet nur Projekt-Status und Contributions.

> **Hinweis:** In der aktuellen Datenbank ist das Café bereits auf 500/500 (Stand aus früheren Tests) — es ist daher sofort gebaut. Zurücksetzen (wenn gewünscht): `db.citystates.updateOne({projectId:"cafe"},{$set:{total:0,status:"open",contributions:[]}})`.

### 2.9 Rangliste

Im Rathaus unter den Projekten: **Top 10 nach XP** (`getLeaderboard`) mit Platz, Avatar, Name, Rang-Badge, Level und XP; der eigene Eintrag ist hervorgehoben.

### 2.10 Jugendwort-Abstimmung

- Eigenes Modal (Header-Button) mit dem Ergebnis der 7c-Abstimmung („Trei", 6 Votes).
- Dahinter eine echte REST-API: `GET/POST/DELETE /api/jugendwort/vote` + `GET /api/jugendwort/admin` (nur Divo). Identität **nur** über den Session-Token (`x-auth-token`-Header/Body) — ein `?user=`-Parameter wird bewusst ignoriert.
- Daten: `public/Jugendwort/jw-data.json` (Wortliste) + `jugendwortChoice` am User.

### 2.11 Spiele-Menü & Downloads

Das 🎓-Menü links (Toggle-Button 🎮) verlinkt externe Spiele (Make It Meme, Skribbl.io, Agar.io, OpenGuessr), das hauseigene `spiel.html` und den Download **„Trash Recorder"** (`public/downloads/`).

### 2.12 Sounds

`SoundManager` (in `script.js`): kleine WAV-Pools mit Cooldown pro Sound, 6 Lautstärke-Kategorien (Master, UI, Notification, Voice, World, Ambient), Einstellungen im Profil, persistiert in `localStorage` (`cucuri_sound`). Enthalten: UI-Klicks, Chat-Sounds, Voice-Join/Leave/Mute, Welt-Schritte/Türen/Sitzen, Job-Sounds. Vor der ersten Nutzer-Interaktion wird kein Sound abgespielt (Browser-Autoplay-Regeln).

### 2.13 Admin-Panel

Nur für den User **„Divo"** (hart codiert, serverseitig geprüft):

| Bereich | Aktionen |
| --- | --- |
| User-Verwaltung | Bann an/aus (kickt sofort aus Voice), Namen ändern |
| Economy-Verwaltung | Coins setzen/hinzufügen/abziehen — **und XP setzen/hinzufügen/abziehen** (`setXp`/`addXp`/`removeXp`), betroffene User werden live aktualisiert |
| Chat-Verwaltung | Gesamten Chat löschen, einzelne Nachrichten löschen (✕ am Nachrichten-Header) |

---

## 3. Technische Architektur

### 3.1 Stack & Ordnerstruktur

```
server.js            Express + Socket.IO + Mongoose: Auth, Chat, Voice-Signaling,
                     Welt-Präsenz, Jobs/Economy/Ränge, Admin — alles server-autoritativ
db.js                (Legacy) Mongo-Client-Verbindung — server.js nutzt eigene Mongoose-Verbindung
users.json           (Legacy, ungenutzt — Daten liegen in MongoDB)
public/
  index.html         Eine Seite: Chat-/Welt-Umschalter, Modals (Profil, Wallet, Jobs, Shop,
                     Rathaus, Voice-Hinweis, Jugendwort), Admin-Panel, Spiele-/Voice-Menü
  script.js          Gesamte Client-Logik (Auth, Chat, Voice, Welt-Engine, Economy-UI, Sounds)
  style.css          Styling (inkl. mobil: Joystick, Panels, Welt-Umschalter)
  spiel.html         Eigenes kleines Spiel (separater Tab)
  Jugendwort/        Jugendwort-Page + Daten + REST-Anbindung
  audio/             WAV-Sounds (ui, chat, voice, world)
  downloads/         Trash Recorder.exe
docs/                Deployment-Notizen (Render-Setup)
scripts/             PowerShell-Helfer für Render-Production-Checks/Deploy
render.yaml          Render-Service-Definition
.env                 MONGO_URI (nicht committen!)
```

**Laufzeit:** Node.js, Express 4, Socket.IO 4, Mongoose 8 (MongoDB Atlas), bcrypt. Kein Build-Step — statische Dateien werden direkt ausgeliefert.

### 3.2 Datenmodelle (MongoDB)

| Model | Felder (Auszug) |
| --- | --- |
| **User** | `username` (unique), `password` (bcrypt), `isBanned`, `authToken`, `bio`, `color`, `avatar`, **`coins`**, **`xp`**, `inventory[]`, `lastWorldPos {x,y,room,zone,floor}`, `jugendwortChoice` |
| **Message** | `username`, `msg`, `timestamp`, `avatar`, `color` (max. 100, FIFO) |
| **VoiceRoom** | `name`, `isDefault` („Lobby"), `createdBy` |
| **CityState** | `projectId` (unique), `total`, `status` (open/completed), `contributions[]` |

Ränge/Level sind **abgeleitet** (`level = floor(xp/150)+1`, Rang über Level-Schwellen) — kein eigenes Feld nötig.

### 3.3 Socket-Events (Referenz)

**Auth/Profil:** `register`, `login`, `loginWithToken`, `logout`, `getProfile`, `saveProfile` · Antworten: `registerSuccess/Error`, `loginSuccess/Error`, `profileData`, `profileSaved`, `loadHistory`, `updateUserList`, `userJoined/Left`

**Chat:** `chatMessage` (Server validiert Bann/Spam, speichert, broadcastet an alle)

**Voice (Lobby):** `getVoiceRooms`, `joinVoiceRoom`, `leaveVoiceRoom`, `voiceRoomsList`, `voicePeers`, `userJoinedVoice`, `userLeftVoice`, `voicePresence`, `voiceMuteState`, `voiceError`, `voiceKicked`, `offer`, `answer`, `iceCandidate`

**Welt:** `worldJoin` → `worldJoined` (+ `worldError`), `worldMove` (throttled Broadcast als `worldPresence` inkl. Level/Rang), `worldLeave`, `worldOffer/worldAnswer/worldIce` (Welt-Voice-Signaling). Präsenz hängt **nicht** mehr am Voice — man erscheint mit Login in der Welt, sobald man sie öffnet.

**Jobs/Economy:** `jobList` → `jobListData`, `jobStart {jobId}`, `jobState`, `jobAbandon`, `jobComplete` → `jobResult`/`jobUpdate`, `getEconomy`/`shopOpen`/`shopBuy` → `economyData`/`shopData`/`shopResult`, `cityInfo`/`cityContribute` → `cityData`/`cityResult`/`buildingUpdate`, `getLeaderboard` → `leaderboardData`, **`xpUpdate`** (Level/Rang live, auch bei Login)

**Admin:** `adminToggleBan`, `adminRenameUser`, `adminClearChat`, `adminDeleteMessage`, `adminEconomy {action: set|add|remove|setXp|addXp|removeXp}`

### 3.4 Voice-Technik (WebRTC)

- **Topologie:** Voll-Mesh (jeder mit jedem) — ideal für Klassenstärke (≤ ~8 pro Raum); darüber hinaus würde ein SFU (mediasoup/livekit) mehr skalieren.
- **STUN/TURN:** Google-STUN + OpenRelay-TURN-Fallback (für Schul-WLAN ohne UDP). Für Dauerbetrieb eigenen TURN (coturn) mit eigenen Credentials eintragen — die OpenRelay-Zugangsdaten sind öffentlich.
- **Sprechanzeige:** `AudioContext`-Analyser misst Peak-Lautstärke pro Stream (200 ms) → Sprech-Ring in Welt + Markierung im Voice-Panel.
- **Mikrofon-Fehler** werden verständlich gemeldet (belegt, blockiert, kein HTTPS …) und sind per Klick auf den Status erneut anfragbar.

### 3.5 Welt-Karte (Koordinaten)

- Karten-Größe 1600×1000, Spieler-Radius 14, Speed 175 px/s.
- **Zonen** (`WORLD.bounds`): `city` (ganz draußen) + je ein Innenraum: `cityhall`, `post`, `gaming`, `chill`, `shop`, `cafe`, `villa`.
- **Räume** (`WORLD.rooms`) = Voice-Gruppen: `city`, `cityhall`, `post`, `gaming`, `chill`, `shop`, `cafe`, `villa_living`, `villa_studio`.
- Der Server hält die **Zonen-/Raum-Whitelists** gespiegelt (`WORLD_ZONES`/`WORLD_ROOMS` in `server.js`) und verwirft `worldMove` mit unbekannten Räumen. Koordinaten werden auf die Karte geklemmt; Aushalten von Wänden verhindert die achsengetrennte Kollisionsauflösung.
- Job-Ziele (`JOB_SPOTS` in `server.js`) verwenden dieselben Koordinaten wie die Karte — bei Karten-Änderungen beide Dateien synchron anpassen.

---

## 4. Sicherheit

- **Passwörter:** bcrypt Cost 12; Lazy-Migration alter Klartext-Accounts; Rate-Limit **10 Fehlversuche pro IP+Username → 15 min Cooldown** (Vergleich vor bcrypt = CPU-Schutz).
- **Registrierung:** Format-Whitelist (3–20 Zeichen), reservierte Namen (Divo, Admin, System …), max. 30 erstellte Accounts + 60 Versuche pro Stunde pro IP (Fehlversuche wie „Name vergeben" verbrauchen kein Account-Budget).
- **Kein Username-Orakel:** vergebene/reservierte Namen geben dieselbe neutrale Antwort.
- **Server-autoritativ:** Economy (Preise, Beträge), Jobs (Ziele, Dauer, Auszahlung), Ränge/XP und Admin-Aktionen werden ausschließlich serverseitig validiert; Client-Eingaben werden gegen Whitelists (Zonen, Räume, Items, Farben, Avatare) geprüft.
- **XSS:** Chat/Bubbles/Listen arbeiten mit `textContent`, keine `innerHTML`-Nutzung mit User-Daten.
- **Identität:** Voice-/Jugendwort-Identität kommt nur aus dem Session-Token, niemals aus URL-Parametern.
- **Bann:** Gebannte User können sich nicht einloggen, nicht in die Welt, nicht in den Voice; Spam-Bann (2 min) greift für Chat **und** Voice.
- **Rate-Limits sind In-Memory** (single instance). Bei mehreren Render-Instanzen wäre Redis nötig.
- **CORS:** In Production gleiche Origin (`NODE_ENV=production`), lokaler Dev `*`; `CORS_ORIGIN`-Env kann Domains festlegen.

## 5. Betrieb & Deployment

- **Hosting:** Render (`render.yaml`), Production-Branch-Helfer in `scripts/` und Notizen in `docs/render-setup.md`.
- **ENV:** `MONGO_URI` (Atlas), optional `PORT`, `CORS_ORIGIN`, `NODE_ENV=production`, `ALLOW_TEST_BYPASS` (Test-User `Tmp*` in die Welt lassen; Standard aus).
- **Start:** `npm start` (Node) bzw. Render-Web-Service. Der Server lauscht auf `0.0.0.0:$PORT`.
- **Wichtig:** Mikrofon/World-Voice brauchen **HTTPS** (Render liefert das) — außer auf `localhost`.
- Bei mehreren Instanzen: World-Präsenz, tempBans und aktive Jobs liegen pro Instanz im RAM → eine Instanz betreiben oder auf Redis/DB umziehen.

## 6. Lokale Entwicklung

```bash
npm install
# .env mit MONGO_URI anlegen
npm start          # http://localhost:3000
```

- Welt für alle offen; zum Testen von Sperr-Zuständen `PUBLIC_WORLD_ENABLED` in `server.js` (und der Kopie in `script.js`) auf `false` setzen.
- Zwei Browser-Fenster (oder Normal+Privat) = zwei User für Voice-/Welt-Tests.
- Syntax-Check ohne Start: `node --check server.js && node --check public/script.js`.

## 7. Debug-Helfer & bekannte Grenzen

**Konsole (`window.__worldDebug()`) zeigt:** Zone, Raum, Position, Kamera, Feststeck-Check (`stuck`), freigeschaltete Gebäude, Voice-Modus, Low-End-Status. Dazu `__worldTp(x, y, zone)` (Test-Teleport), `__worldEmit(event, daten)` (Socket-Manuell-Test) und `__worldDebug().cityApply` (Letzte Stadt-Daten-Übernahme). Diese Helfer sind bewusst klein; sie ermöglichen keine Rechte, die der Server nicht ohnehin dem Client vertraut (Positionen sind client-autoritativ, Jobs/Economy aber server-geprüft).

**Bekannte Grenzen:**
- Voice-Mesh ist für Klassengrößen (~≤ 8 pro Raum) gedacht.
- Aktive Jobs, tempBans und Welt-Präsenz sind RAM-only (Server-Neustart = weg).
- „Kühlschrank"-Shop ist serverseitig definiert, aber noch mit keinem Möbelstück in der Welt verbunden.
- Das alte `db.js`/`users.json` sind Legacy-Reste und werden nicht benutzt.
