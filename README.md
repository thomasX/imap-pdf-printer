# Mail-PDF Printer

A cross-platform desktop application for **Windows** and **macOS** that connects to an IMAP mailbox, filters unread emails by subject, and automatically prints attached PDF files to a selected printer.

Built with Node.js and Electron by **T. Margreiter**.

---

## Features

- **IMAP Mailbox Filtering:** Searches unread emails in your inbox matching a custom subject keyword.
- **Preview & Selection:** Lists all matching emails and their PDF attachments before printing so you can select or deselect individual messages.
- **Printer Selection:** Automatically detects all locally installed printers on Windows and macOS.
- **Post-Print Mail Organization:** Marks processed emails as read and optionally moves them to a selectable IMAP folder (e.g., `Archive` or `Printed`).
- **Optional Local PDF Backup:** Saves a copy of every printed PDF to a chosen local directory with an automatic date prefix (`YYYY-MM-DD_filename.pdf`).
- **Local Configuration:** Stores settings locally in your user home directory (`~/.imap-pdf-printer/config.json`).

---

## Installation (End Users)

Download the latest installer for your operating system from the [Releases](../../releases) page:

- **Windows:** Run `Mail-PDF Printer Setup 2.0.0.exe` and follow the installation wizard.
- **macOS (Apple Silicon):** Open the `.dmg` or `.pkg` file and move **Mail-PDF Printer** into your `Applications` folder.
  open bash and type the following commands:
  xattr -cr "/Applications/Mail-PDF Drucker.app"
  496  codesign --force --deep --sign - "/Applications/Mail-PDF Drucker.app"

### Note for macOS Users (Gatekeeper)
Because unsigned open-source builds are not notarized by Apple, macOS Gatekeeper may show a security warning on first launch. To allow the app to run, open **Terminal** and execute:

```bash
xattr -cr "/Applications/Mail-PDF Printer.app"
codesign --force --deep --sign - "/Applications/Mail-PDF Printer.app"
```

---

## Email Provider Requirements

For providers such as **Gmail**, **GMX**, **Web.de**, or **Outlook**, you typically need to:
1. Enable **IMAP access** in your webmail settings.
2. Generate a dedicated **App Password** if Two-Factor Authentication (2FA) is enabled.

---

## Development & Building from Source

### Prerequisites
- [Node.js](https://nodejs.org/) (v18 or higher recommended)

### Run Locally
```bash
git clone https://github.com/YOUR-USERNAME/mail-pdf-printer.git
cd mail-pdf-printer
npm install
npm start
```

### Build Installers
- **Windows (`.exe` NSIS Installer):**
  ```bash
  npm run build:win
  ```
- **macOS (`.dmg` / `.pkg` Apple Silicon):**
  ```bash
  npm run build:mac --arm64 -Build
  ```

All compiled binaries will be placed in the `dist/` directory.

---

## License

This project is licensed under the **MIT License** – see the [LICENSE](LICENSE) file for details.
