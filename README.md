# Mail-PDF Auto-Drucker (Windows & macOS)

## 1. Installation & Starten
```bash
npm install
npm start
```

## 2. Installer erstellen
* **macOS (Apple Silicon .dmg):**
  ```bash
  rm -rf dist && npm run build:mac --arm64 -Build
  ```
* **Windows (Setup .exe):**
  ```bash
  npm run build:win
  ```
## 3. Installation auf MacOS
* die Datei Mail-PDF Drucker-1.0.0-arm64.dmg aus dem dist verzeichnis starten und installieren
* wenn kein apple-code-signing zertifikat vorhanden ist dann müssen noch folgene commands abgesetzt werden: 

xattr -cr "/Applications/Mail-PDF Drucker.app";
codesign --force --deep --sign - "/Applications/Mail-PDF Drucker.app" 