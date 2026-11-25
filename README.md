# Mail-PDF Auto-Drucker (Windows & macOS)

Plattformunabhängige Desktop-Anwendung zum Abrufen von ungelesenen E-Mails mit PDF-Anhängen und automatischem Ausdrucken.

## Enthalten
- `main.js` – Electron-Hauptprozess (öffnet das Anwendungsfenster und schließt es über den Schließen-Button)
- `app.js` – Express-Backend & Oberfläche (unterstützt Windows `pdf-to-printer` und macOS `unix-print`)
- `package.json` – Abhängigkeiten & Installer-Konfiguration (`electron-builder`)

## Einrichtung & Testen
1. Terminal / Eingabeaufforderung in diesem Ordner öffnen.
2. Abhängigkeiten installieren:
   ```bash
   npm install
   ```
3. App lokal starten:
   ```bash
   npm start
   ```

## Installer erstellen (inkl. Node.js-Umgebung)
- **Windows (`.exe` Setup):**
  ```bash
  npm run build:win
  ```
- **macOS (`.dmg` Universal-Installer, auf einem Mac ausführen):**
  ```bash
  npm run build:mac
  ```

Die fertigen Installer landen anschließend im Ordner `dist/`.
