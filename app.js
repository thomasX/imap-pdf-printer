const express = require('express');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, execSync } = require('child_process');
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');

const isWin = process.platform === 'win32';
const winPrinter = isWin ? require('pdf-to-printer') : null;

const CONFIG_DIR = path.join(os.homedir(), '.imap-pdf-printer');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
}

function loadConfig() {
    if (fs.existsSync(CONFIG_FILE)) {
        try {
            return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
        } catch (e) {
            console.error('Config-Lesefehler:', e);
        }
    }
    return {
        host: '',
        port: 993,
        user: '',
        pass: '',
        subject: 'Rechnung',
        printer: '',
        moveFolder: '',
        saveLocal: false,
        localDir: ''
    };
}

function createImapClient(config) {
    const client = new ImapFlow({
        host: config.host,
        port: Number(config.port) || 993,
        secure: true,
        auth: { user: config.user, pass: config.pass },
        logger: false,
        socketTimeout: 60000
    });

    client.on('error', (err) => {
        console.error('IMAP Socket-Hinweis:', err.message);
    });

    return client;
}

function printPdfFile(filePath, printerName) {
    if (isWin) {
        const opts = printerName ? { printer: printerName } : {};
        return winPrinter.print(filePath, opts);
    }

    return new Promise((resolve, reject) => {
        const args = [];
        if (printerName && printerName.trim() !== '') {
            args.push('-d', printerName.trim());
        }
        args.push(filePath);

        execFile('/usr/bin/lp', args, (err, stdout, stderr) => {
            if (err) {
                return reject(new Error(stderr || err.message));
            }
            resolve(stdout);
        });
    });
}

function startServer({ onShutdown, getPrinters, selectFolder }) {
    return new Promise((resolve) => {
        const app = express();
        app.use(express.json());

        // API: Initialisierung & Druckerliste
        app.get('/api/init', async (req, res) => {
            const config = loadConfig();
            let printers = [];

            try {
                if (typeof getPrinters === 'function') {
                    const nativeList = await getPrinters();
                    printers = (nativeList || []).map(p => ({
                        name: p.name,
                        displayName: p.displayName || p.name
                    }));
                }
            } catch (e) {
                console.error('getPrinters Fehler:', e);
            }

            if (printers.length === 0 && process.platform === 'darwin') {
                try {
                    const out = execSync('/usr/bin/lpstat -e', {
                        encoding: 'utf8',
                        env: { ...process.env, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' }
                    });
                    printers = out
                        .split(/\r?\n/)
                        .map(s => s.trim())
                        .filter(Boolean)
                        .map(name => ({ name, displayName: name }));
                } catch (e) {
                    console.error('lpstat -e Fehler:', e.message);
                }
            }

            res.json({ config, printers });
        });

        // API: Lokalen Ordner wählen
        app.post('/api/choose-folder', async (req, res) => {
            if (typeof selectFolder !== 'function') {
                return res.status(500).json({ message: 'Ordner-Dialog nicht verfügbar.' });
            }
            const folderPath = await selectFolder();
            res.json({ folderPath });
        });

        // API: IMAP-Ordner laden
        app.post('/api/folders', async (req, res) => {
            const config = req.body;
            if (!config.host || !config.user || !config.pass) {
                return res.status(400).json({ message: 'Bitte zuerst Server, E-Mail und Passwort eintragen.' });
            }

            const client = createImapClient(config);
            try {
                await client.connect();
                const list = await client.list();
                await client.logout();
                const folders = list.map(f => f.path).filter(p => p.toUpperCase() !== 'INBOX');
                res.json({ folders });
            } catch (err) {
                res.status(500).json({ message: 'Ordner konnten nicht geladen werden: ' + err.message });
            }
        });

        // API: Config speichern
        app.post('/api/save', (req, res) => {
            fs.writeFileSync(CONFIG_FILE, JSON.stringify(req.body, null, 2));
            res.json({ success: true });
        });

        // API: Mails suchen
        app.post('/api/search', async (req, res) => {
            const config = loadConfig();
            if (!config.host || !config.user || !config.pass) {
                return res.status(400).json({ message: 'Bitte zuerst Mail-Daten eintragen!' });
            }

            const client = createImapClient(config);
            const foundMails = [];

            try {
                await client.connect();
                let lock = await client.getMailboxLock('INBOX');

                try {
                    const messages = client.fetch(
                        { seen: false, subject: config.subject },
                        { source: true, uid: true }
                    );

                    for await (let msg of messages) {
                        const parsed = await simpleParser(msg.source);
                        const pdfs = (parsed.attachments || [])
                            .filter(att => att.contentType === 'application/pdf')
                            .map(att => att.filename || 'Unbenannt.pdf');

                        if (pdfs.length > 0) {
                            foundMails.push({
                                uid: msg.uid,
                                subject: parsed.subject || '(Kein Betreff)',
                                from: parsed.from?.text || 'Unbekannt',
                                date: parsed.date ? new Date(parsed.date).toLocaleString('de-AT') : '',
                                pdfs: pdfs
                            });
                        }
                    }
                } finally {
                    lock.release();
                }
                await client.logout();
                res.json({ mails: foundMails });
            } catch (err) {
                res.status(500).json({ message: 'Fehler beim Abruf: ' + err.message });
            }
        });

        // API: Ausgewählte PDFs drucken & optional lokal speichern
        app.post('/api/print', async (req, res) => {
            const { uids } = req.body;
            const config = loadConfig();

            if (!uids || uids.length === 0) {
                return res.status(400).json({ message: 'Keine E-Mails zum Drucken ausgewählt.' });
            }

            if (config.saveLocal && (!config.localDir || !fs.existsSync(config.localDir))) {
                return res.status(400).json({ message: 'Bitte zuerst einen gültigen lokalen Zielordner auswählen!' });
            }

            const client = createImapClient(config);
            const filesToPrint = [];

            // Schritt 1: Mails & PDFs über IMAP herunterladen
            try {
                await client.connect();
                let lock = await client.getMailboxLock('INBOX');

                try {
                    for (const uid of uids) {
                        const msg = await client.fetchOne(String(uid), { source: true, uid: true }, { uid: true });
                        if (msg && msg.source) {
                            const parsed = await simpleParser(msg.source);
                            if (parsed.attachments) {
                                for (let att of parsed.attachments) {
                                    if (att.contentType === 'application/pdf') {
                                        const origName = (att.filename || 'dokument.pdf').replace(/[\/\\?%*:|"<>]/g, '_');
                                        const tempPath = path.join(os.tmpdir(), 'temp_' + Date.now() + '_' + origName);
                                        fs.writeFileSync(tempPath, att.content);
                                        filesToPrint.push({ tempPath: tempPath, origName: origName });
                                    }
                                }
                            }

                            try {
                                await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
                            } catch (flagErr) {
                                console.error('Flag-Fehler (ignoriert):', flagErr.message);
                            }
                        }
                    }

                    if (config.moveFolder) {
                        try {
                            await client.messageMove(uids.map(String), config.moveFolder, { uid: true });
                        } catch (moveErr) {
                            console.error('Verschieben-Fehler:', moveErr.message);
                        }
                    }
                } finally {
                    lock.release();
                }

                try {
                    await client.logout();
                } catch (logoutErr) {
                    console.error('Logout-Hinweis (ignoriert):', logoutErr.message);
                }
            } catch (imapErr) {
                filesToPrint.forEach(item => {
                    if (fs.existsSync(item.tempPath)) fs.unlinkSync(item.tempPath);
                });
                return res.status(500).json({ message: 'IMAP-Fehler: ' + imapErr.message });
            }

            if (filesToPrint.length === 0) {
                return res.status(400).json({ message: 'Keine PDF-Anhänge in den ausgewählten Mails gefunden.' });
            }

            // Schritt 2: Optional lokal speichern & an Drucker senden
            let savedCount = 0;

            try {
                for (const item of filesToPrint) {
                    if (config.saveLocal && config.localDir) {
                        const today = new Date().toISOString().slice(0, 10);
                        let targetPath = path.join(config.localDir, today + '_' + item.origName);

                        let counter = 1;
                        while (fs.existsSync(targetPath)) {
                            const ext = path.extname(item.origName);
                            const base = path.basename(item.origName, ext);
                            targetPath = path.join(config.localDir, today + '_' + base + '_' + counter + ext);
                            counter++;
                        }

                        fs.copyFileSync(item.tempPath, targetPath);
                        savedCount++;
                    }

                    await printPdfFile(item.tempPath, config.printer);

                    if (fs.existsSync(item.tempPath)) {
                        fs.unlinkSync(item.tempPath);
                    }
                }

                const moveInfo = config.moveFolder ? ' und nach „' + config.moveFolder + '“ verschoben' : '';
                const saveInfo = savedCount > 0 ? ' (' + savedCount + ' lokal gespeichert)' : '';
                res.json({ message: filesToPrint.length + ' PDF(s) gedruckt' + moveInfo + saveInfo + '.' });
            } catch (printErr) {
                filesToPrint.forEach(item => {
                    if (fs.existsSync(item.tempPath)) fs.unlinkSync(item.tempPath);
                });
                res.status(500).json({ message: 'Druck-Fehler: ' + printErr.message });
            }
        });

        // API: Beenden
        app.post('/api/shutdown', (req, res) => {
            res.json({ ok: true });
            setTimeout(() => {
                if (onShutdown) onShutdown();
                else process.exit(0);
            }, 150);
        });

        // HTML-Oberfläche
        app.get('/', (req, res) => {
            res.send(`<!DOCTYPE html>
<html lang="de">
<head>
    <meta charset="UTF-8">
    <title>Mail-PDF Printer</title>
    <style>
        body { font-family: system-ui, -apple-system, sans-serif; background: #f4f6f8; display: flex; justify-content: center; padding: 24px; margin: 0; }
        .card { background: white; padding: 26px; border-radius: 12px; box-shadow: 0 4px 15px rgba(0,0,0,0.08); width: 100%; max-width: 560px; }
        h2 { margin-top: 0; color: #1e293b; }
        .grid { display: grid; grid-template-columns: 2fr 1fr; gap: 12px; }
        .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        label { display: block; margin-top: 12px; font-weight: 600; font-size: 13px; color: #475569; }
        input { width: 100%; padding: 9px; margin-top: 4px; border: 1px solid #cbd5e1; border-radius: 6px; box-sizing: border-box; font-size: 14px; }
        .folder-row { display: flex; gap: 6px; margin-top: 4px; }
        .btn-icon { padding: 0 12px; background: #e2e8f0; border: 1px solid #cbd5e1; border-radius: 6px; cursor: pointer; font-size: 15px; flex-shrink: 0; }
        .btn-icon:hover { background: #cbd5e1; }
        
        /* Custom Dropdown Styles */
        .custom-select { position: relative; width: 100%; }
        .custom-select-trigger {
            width: 100%; padding: 9px 12px; border: 1px solid #cbd5e1; border-radius: 6px;
            background: #fff; font-size: 14px; cursor: pointer; display: flex;
            justify-content: space-between; align-items: center; box-sizing: border-box;
            user-select: none; min-height: 38px; color: #0f172a;
        }
        .custom-select-trigger:hover { border-color: #94a3b8; }
        .custom-select-trigger span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .custom-options {
            position: absolute; top: 100%; left: 0; right: 0; background: #fff;
            border: 1px solid #cbd5e1; border-radius: 6px; margin-top: 4px;
            max-height: 210px; overflow-y: auto; z-index: 9999; display: none;
            box-shadow: 0 8px 20px rgba(0,0,0,0.18);
        }
        .custom-options.open { display: block; }
        .custom-option { padding: 9px 12px; font-size: 13px; cursor: pointer; border-bottom: 1px solid #f1f5f9; color: #1e293b; }
        .custom-option:hover { background: #e0f2fe; color: #0369a1; }
        .custom-option.selected { background: #2563eb; color: #fff; font-weight: 600; }

        .buttons { display: flex; gap: 10px; margin-top: 22px; }
        button.action { flex: 1; padding: 11px; border: none; border-radius: 6px; font-size: 14px; font-weight: 600; cursor: pointer; transition: 0.15s; }
        .btn-save { background: #e2e8f0; color: #1e293b; }
        .btn-save:hover { background: #cbd5e1; }
        .btn-search { background: #0284c7; color: white; }
        .btn-search:hover { background: #0369a1; }
        .btn-close { background: #fee2e2; color: #991b1b; }
        .btn-close:hover { background: #fecaca; }
        .btn-print { background: #16a34a; color: white; margin-top: 15px; width: 100%; font-size: 15px; padding: 12px; border: none; border-radius: 6px; font-weight: 600; cursor: pointer; }
        .btn-print:hover { background: #15803d; }
        #preview-box { margin-top: 20px; border-top: 1px solid #e2e8f0; padding-top: 15px; display: none; }
        .mail-item { display: flex; align-items: flex-start; gap: 10px; padding: 10px; border: 1px solid #e2e8f0; border-radius: 8px; margin-bottom: 8px; background: #f8fafc; }
        .mail-item input[type="checkbox"] { width: 18px; height: 18px; margin-top: 3px; cursor: pointer; }
        .mail-info { flex: 1; font-size: 13px; }
        .mail-subject { font-weight: bold; color: #0f172a; font-size: 14px; }
        .mail-meta { color: #64748b; margin: 2px 0; }
        .mail-pdfs { color: #0284c7; font-weight: 600; margin-top: 4px; }
        #status { margin-top: 16px; padding: 12px; border-radius: 6px; display: none; font-size: 14px; }
        .success { background: #dcfce7; color: #166534; display: block !important; }
        .error { background: #fee2e2; color: #991b1b; display: block !important; }
        .info { background: #e0f2fe; color: #075985; display: block !important; }
        .done-screen { text-align: center; padding: 30px 10px; }
        .done-screen h2 { color: #16a34a; font-size: 24px; }
        .done-screen p { color: #475569; font-size: 15px; }
    </style>
</head>
<body>
    <div class="card" id="main-card">
        <h2>🖨️ Mail-PDF Printer</h2>
        
        <div class="grid">
            <div>
                <label>IMAP Server</label>
                <input type="text" id="host" placeholder="imap.gmx.net">
            </div>
            <div>
                <label>Port</label>
                <input type="number" id="port" value="993">
            </div>
        </div>

        <div class="grid-2">
            <div>
                <label>E-Mail Adresse</label>
                <input type="email" id="user">
            </div>
            <div>
                <label>Passwort / App-Passwort</label>
                <input type="password" id="pass">
            </div>
        </div>

        <div class="grid-2">
            <div>
                <label>Betreff-Filter</label>
                <input type="text" id="subject">
            </div>
            <div>
                <label>Ziel-Drucker</label>
                <div class="folder-row">
                    <div class="custom-select">
                        <input type="hidden" id="printer" value="">
                        <div class="custom-select-trigger" onclick="toggleMenu('printer-options', event)">
                            <span id="printer-label">Standarddrucker verwenden</span>
                            <span>▾</span>
                        </div>
                        <div class="custom-options" id="printer-options"></div>
                    </div>
                    <button type="button" class="btn-icon" title="Druckerliste neu laden" onclick="reloadPrinters()">🔄</button>
                </div>
            </div>
        </div>

        <label>Nach dem Drucken verschieben nach (optional)</label>
        <div class="folder-row">
            <div class="custom-select">
                <input type="hidden" id="moveFolder" value="">
                <div class="custom-select-trigger" onclick="toggleMenu('folder-options', event)">
                    <span id="folder-label">Im Posteingang belassen (nur als gelesen markieren)</span>
                    <span>▾</span>
                </div>
                <div class="custom-options" id="folder-options"></div>
            </div>
            <button type="button" class="btn-icon" title="Ordner vom Server laden" onclick="loadFolders(false)">🔄</button>
        </div>

        <div style="margin-top: 14px; padding-top: 12px; border-top: 1px solid #e2e8f0;">
            <label style="display: flex; align-items: center; gap: 8px; margin-top: 0; cursor: pointer;">
                <input type="checkbox" id="saveLocal" style="width: 16px; height: 16px; margin: 0;">
                <span>PDFs zusätzlich in lokalem Ordner speichern</span>
            </label>
            <div id="localDirBox" class="folder-row" style="margin-top: 8px;">
                <input type="text" id="localDir" readonly placeholder="Kein Ordner ausgewählt..." style="margin-top: 0; background: #f8fafc; color: #334155;">
                <button type="button" class="btn-icon" style="font-size: 13px; white-space: nowrap;" onclick="chooseLocalDir()">📂 Ordner wählen…</button>
            </div>
        </div>

        <div class="buttons">
            <button class="action btn-save" onclick="saveConfig(false)">💾 Speichern</button>
            <button class="action btn-search" onclick="searchMails()">🔍 Mails suchen</button>
            <button class="action btn-close" onclick="closeApp()">✖️ Schließen</button>
        </div>

        <div id="status"></div>

        <div id="preview-box">
            <h3 style="margin: 0 0 10px 0; font-size: 15px; color: #334155;">Gefundene E-Mails mit PDF:</h3>
            <div id="mail-list"></div>
            <button class="btn-print" onclick="printSelected()">🖨️ Ausgewählte PDFs drucken</button>
        </div>
    </div>

    <script>
        function toggleMenu(menuId, e) {
            e.stopPropagation();
            document.querySelectorAll('.custom-options').forEach(el => {
                if (el.id !== menuId) el.classList.remove('open');
            });
            document.getElementById(menuId).classList.toggle('open');
        }

        document.addEventListener('click', () => {
            document.querySelectorAll('.custom-options').forEach(el => el.classList.remove('open'));
        });

        function renderCustomSelect(optionsContainerId, hiddenInputId, labelId, items, selectedValue, defaultLabel) {
            const container = document.getElementById(optionsContainerId);
            container.innerHTML = '';

            const allItems = [{ value: '', label: defaultLabel }].concat(items);
            let activeLabel = defaultLabel;

            allItems.forEach(item => {
                const div = document.createElement('div');
                div.className = 'custom-option' + (item.value === (selectedValue || '') ? ' selected' : '');
                div.textContent = item.label;
                div.onclick = (e) => {
                    e.stopPropagation();
                    document.getElementById(hiddenInputId).value = item.value;
                    document.getElementById(labelId).textContent = item.label;
                    container.classList.remove('open');
                    container.querySelectorAll('.custom-option').forEach(el => el.classList.remove('selected'));
                    div.classList.add('selected');
                };
                container.appendChild(div);

                if (item.value === (selectedValue || '')) {
                    activeLabel = item.label;
                }
            });

            document.getElementById(hiddenInputId).value = selectedValue || '';
            document.getElementById(labelId).textContent = activeLabel;
        }

        async function chooseLocalDir() {
            const res = await fetch('/api/choose-folder', { method: 'POST' });
            const data = await res.json();
            if (data.folderPath) {
                document.getElementById('localDir').value = data.folderPath;
                document.getElementById('saveLocal').checked = true;
            }
        }

        async function reloadPrinters() {
            showStatus('Suche installierte Drucker...', 'info');
            const current = document.getElementById('printer').value;
            const res = await fetch('/api/init');
            const data = await res.json();
            const items = (data.printers || []).map(p => ({
                value: typeof p === 'string' ? p : p.name,
                label: (typeof p === 'object' && p.displayName) ? p.displayName : (typeof p === 'string' ? p : p.name)
            }));
            renderCustomSelect('printer-options', 'printer', 'printer-label', items, current, 'Standarddrucker verwenden');
            showStatus(items.length + ' Drucker gefunden.', 'success');
        }

        async function init() {
            const res = await fetch('/api/init');
            const data = await res.json();

            document.getElementById('host').value = data.config.host || '';
            document.getElementById('port').value = data.config.port || 993;
            document.getElementById('user').value = data.config.user || '';
            document.getElementById('pass').value = data.config.pass || '';
            document.getElementById('subject').value = data.config.subject || '';
            document.getElementById('saveLocal').checked = Boolean(data.config.saveLocal);
            document.getElementById('localDir').value = data.config.localDir || '';

            const printerItems = (data.printers || []).map(p => ({
                value: typeof p === 'string' ? p : p.name,
                label: (typeof p === 'object' && p.displayName) ? p.displayName : (typeof p === 'string' ? p : p.name)
            }));
            renderCustomSelect('printer-options', 'printer', 'printer-label', printerItems, data.config.printer, 'Standarddrucker verwenden');

            const initialFolders = data.config.moveFolder ? [{ value: data.config.moveFolder, label: data.config.moveFolder }] : [];
            renderCustomSelect('folder-options', 'moveFolder', 'folder-label', initialFolders, data.config.moveFolder, 'Im Posteingang belassen (nur als gelesen markieren)');

            if (data.config.host && data.config.user && data.config.pass) {
                loadFolders(true);
            }
        }

        async function loadFolders(silent) {
            if (!silent) showStatus('Lade IMAP-Ordner...', 'info');
            const res = await fetch('/api/folders', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(getFormData())
            });
            const data = await res.json();

            if (!res.ok) {
                if (!silent) showStatus(data.message, 'error');
                return;
            }

            const currentFolder = document.getElementById('moveFolder').value;
            const folderItems = (data.folders || []).map(f => ({ value: f, label: f }));
            renderCustomSelect('folder-options', 'moveFolder', 'folder-label', folderItems, currentFolder, 'Im Posteingang belassen (nur als gelesen markieren)');

            if (!silent) showStatus('Ordnerliste aktualisiert!', 'success');
        }

        function getFormData() {
            return {
                host: document.getElementById('host').value,
                port: document.getElementById('port').value,
                user: document.getElementById('user').value,
                pass: document.getElementById('pass').value,
                subject: document.getElementById('subject').value,
                printer: document.getElementById('printer').value,
                moveFolder: document.getElementById('moveFolder').value,
                saveLocal: document.getElementById('saveLocal').checked,
                localDir: document.getElementById('localDir').value
            };
        }

        function showStatus(msg, type) {
            const el = document.getElementById('status');
            el.textContent = msg;
            el.className = type;
        }

        async function saveConfig(silent) {
            await fetch('/api/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(getFormData())
            });
            if (!silent) showStatus('Einstellungen gespeichert!', 'success');
        }

        async function searchMails() {
            await saveConfig(true);
            showStatus('Durchsuche Postfach...', 'info');
            document.getElementById('preview-box').style.display = 'none';

            const res = await fetch('/api/search', { method: 'POST' });
            const data = await res.json();

            if (!res.ok) return showStatus(data.message, 'error');
            if (data.mails.length === 0) {
                return showStatus('Keine ungelesenen Mails mit passendem Betreff & PDF gefunden.', 'info');
            }

            document.getElementById('status').style.display = 'none';
            const list = document.getElementById('mail-list');
            list.innerHTML = '';

            data.mails.forEach(mail => {
                const div = document.createElement('div');
                div.className = 'mail-item';
                div.innerHTML =
                    '<input type="checkbox" class="mail-cb" value="' + mail.uid + '" checked>' +
                    '<div class="mail-info">' +
                        '<div class="mail-subject">' + mail.subject + '</div>' +
                        '<div class="mail-meta">Von: ' + mail.from + ' • ' + mail.date + '</div>' +
                        '<div class="mail-pdfs">📎 ' + mail.pdfs.join(', ') + '</div>' +
                    '</div>';
                list.appendChild(div);
            });

            document.getElementById('preview-box').style.display = 'block';
        }

        async function printSelected() {
            const checkboxes = document.querySelectorAll('.mail-cb:checked');
            const uids = Array.from(checkboxes).map(cb => Number(cb.value));

            if (uids.length === 0) return showStatus('Bitte wähle mindestens eine Mail aus.', 'error');

            showStatus('Sende PDFs an den Drucker...', 'info');
            const res = await fetch('/api/print', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ uids })
            });
            const data = await res.json();

            if (res.ok) {
                document.getElementById('main-card').innerHTML =
                    '<div class="done-screen">' +
                        '<h2>✅ Alles erledigt!</h2>' +
                        '<p>' + data.message + '</p>' +
                        '<button class="action" style="background: #1e293b; color: white; margin-top: 20px; width: 200px;" onclick="closeApp()">' +
                            '✖️ Fenster schließen' +
                        '</button>' +
                    '</div>';
            } else {
                showStatus(data.message, 'error');
            }
        }

        async function closeApp() {
            await fetch('/api/shutdown', { method: 'POST' });
            window.close();
        }

        init();
    </script>
</body>
</html>`);
        });

        const server = app.listen(0, '127.0.0.1', () => {
            resolve(server.address().port);
        });
    });
}

module.exports = { startServer };
