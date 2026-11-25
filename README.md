# IMAP PDF Auto-Drucker

Dieses kleine Node.js-Tool ruft ungelesene E-Mails mit einem bestimmten Betreff über IMAP ab, zeigt eine Vorschau der gefundenen PDF-Anhänge in einer lokalen Weboberfläche an, druckt die ausgewählten PDFs aus und verschiebt die E-Mails optional in einen Zielordner.

## Voraussetzungen
- **Node.js** (Version 18 oder neuer) muss auf dem Computer installiert sein.

## Installation (einmalig)
1. Entpacke diesen Ordner an einen beliebigen Ort (z. B. `C:\Tools\imap-pdf-printer`).
2. Öffne eine Eingabeaufforderung (CMD) oder PowerShell in diesem Ordner.
3. Führe folgenden Befehl aus, um alle benötigten Pakete zu installieren:
   ```bash
   npm install
   ```

## Starten & Desktop-Button einrichten (Windows)
- **Unsichtbarer Start (empfohlen):** Mache einen Rechtsklick auf die Datei `PDFs Drucken.vbs` -> *Senden an* -> *Desktop (Verknüpfung erstellen)*.
  - Über *Rechtsklick auf die Verknüpfung -> Eigenschaften -> Anderes Symbol* kannst du ein Drucker-Icon auswählen.
  - Da die `.vbs`-Datei relative Pfade nutzt, funktioniert sie aus jedem Ordner heraus ohne Anpassung!
- **Start mit Konsole (zum Testen/Fehlersuche):** Starte einfach die `start.bat`.

## macOS / Linux Hinweis
Für macOS oder Linux muss in der `package.json` und `app.js` das Paket `pdf-to-printer` durch `unix-print` ersetzt werden.

## git initialized 2026-11-25

