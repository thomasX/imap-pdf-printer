const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');

const isWin = process.platform === 'win32';
const printerLib = isWin ? require('pdf-to-printer') : require('unix-print');

const APP_DIR = path.join(os.homedir(), '.imap-pdf-printer');
if (!fs.existsSync(APP_DIR)) {
    fs.mkdirSync(APP_DIR, { recursive: true });
}
const CONFIG_FILE = path.join(APP_DIR, 'config.json');

function loadConfig() {
    if (fs.existsSync(CONFIG_FILE)) {
        try {
            return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
        } catch (e) {
            console.error('Fehler beim Lesen der Config:', e);
        }
    }
    return { host: '', port: 993, user: '', pass: '', subject: 'Rechnung', printer: '', moveFolder: '' };
}

function createImapClient(config) {
    return new ImapFlow({
        host: config.host,
        port: Number(config.port) || 993,
        secure: true,
        auth: { user: config.user, pass: config.pass },
        logger: false
    });
}

async function getAvailablePrinters() {
    if (isWin) {
        return await printerLib.getPrinters();
    } else {
        const list = await printerLib.getPrinters();
        return list.map(p => (typeof p === 'string' ? { name: p } : { name: p.printer || p.name }));
    }
}

async function printPdfFile(filePath, printerName) {
    if (isWin) {
        const opts = printerName ? { printer: printerName } : {};
        await printerLib.print(filePath, opts);
    } else {
        await printerLib.print(filePath, printerName || undefined);
    }
}

function startServer(onShutdown) {
    return new Promise((resolve) => {
        const app = express();
        app.use(express.json());

        app.get('/api/init', async (req, res) => {
            const config = loadConfig();
            let printers = [];
            try {
                printers = await getAvailablePrinters();
            } catch (e) {
                console.error('Drucker-Fehler:', e);
            }
            res.json({ config, printers });
        });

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

        app.post('/api/save', (req, res) => {
            fs.writeFileSync(CONFIG_FILE, JSON.stringify(req.body, null, 2));
            res.json({ success: true });
        });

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
                    const searchCriteria = { seen: false };
                    if (config.subject && config.subject.trim() !== '') {
                        searchCriteria.subject = config.subject.trim();
                    }

                    const messages = client.fetch(searchCriteria, { source: true, uid: true });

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

        app.post('/api/print', async (req, res) => {
            const { uids } = req.body;
            const config = loadConfig();

            if (!uids || uids.length === 0) {
                return res.status(400).json({ message: 'Keine E-Mails zum Drucken ausgewählt.' });
            }

            const client = createImapClient(config);
            let printedCount = 0;

            try {
                await client.connect();
                let lock = await client.getMailboxLock('INBOX');

                try {
                    const messages = client.fetch(uids, { source: true, uid: true }, { uid: true });

                    for await (let msg of messages) {
                        const parsed = await simpleParser(msg.source);
                        if (parsed.attachments) {
                            for (let att of parsed.attachments) {
                                if (att.contentType === 'application/pdf') {
                                    const safeName = (att.filename || 'doc.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
                                    const tempPath = path.join(os.tmpdir(), `imap_print_${Date.now()}_${safeName}`);
                                    fs.writeFileSync(tempPath, att.content);

                                    await printPdfFile(tempPath, config.printer);

                                    if (fs.existsSync(tempPath)) {
                                        fs.unlinkSync(tempPath);
                                    }
                                    printedCount++;
                                }
                            }
                        }
                        await client.messageFlagsAdd({ uid: msg.uid }, ['\Seen'], { uid: true });
                    }

                    if (config.moveFolder) {
                        await client.messageMove(uids, config.moveFolder, { uid: true });
                    }
                } finally {
                    lock.release();
                }
                await client.logout();

                const moveInfo = config.moveFolder ? ` und nach „${config.moveFolder}“ verschoben` : '';
                res.json({ message: `${printedCount} PDF(s) gedruckt${moveInfo}.` });
            } catch (err) {
                res.status(500).json({ message: 'Fehler beim Verarbeiten: ' + err.message });
            }
        });

        app.post('/api/shutdown', (req, res) => {
            res.json({ ok: true });
            setTimeout(() => {
                if (typeof onShutdown === 'function') {
                    onShutdown();
                } else {
                    process.exit(0);
                }
            }, 150);
        });

        app.get('/', (req, res) => {
            res.send(`<!DOCTYPE html>
<html lang="de">
<head>
    <meta charset="UTF-8">
    <title>IMAP PDF Auto-Drucker</title>
    <style>
        body { font-family: system-ui, -apple-system, sans-serif; background: #f4f6f8; display: flex; justify-content: center; padding: 24px; margin: 0; }
        .card { background: white; padding: 26px; border-radius: 12px; box-shadow: 0 4px 15px rgba(0,0,0,0.08); width: 100%; max-width: 550px; }
        h2 { margin-top: 0; color: #1e293b; }
        .grid { display: grid; grid-template-columns: 2fr 1fr; gap: 12px; }
        .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        label { display: block; margin-top: 12px; font-weight: 600; font-size: 13px; color: #475569; }
        input, select { width: 100%; padding: 9px; margin-top: 4px; border: 1px solid #cbd5e1; border-radius: 6px; box-sizing: border-box; font-size: 14px; }
        .folder-row { display: flex; gap: 6px; margin-top: 4px; }
        .folder-row select { margin-top: 0; }
        .btn-icon { padding: 0 12px; background: #e2e8f0; border: 1px solid #cbd5e1; border-radius: 6px; cursor: pointer; font-size: 15px; }
        .btn-icon:hover { background: #cbd5e1; }
        .buttons { display: flex; gap: 8px; margin-top: 22px; }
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
        <h2>🖨️ Mail-PDF Drucker</h2>
        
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
                <select id="printer"><option value="">Standarddrucker</option></select>
            </div>
        </div>

        <div>
            <label>Nach dem Drucken verschieben nach (optional)</label>
            <div class="folder-row">
                <select id="moveFolder"><option value="">Im Posteingang belassen (nur als gelesen markieren)</option></select>
                <button type="button" class="btn-icon" title="Ordner vom Server laden" onclick="loadFolders()">🔄</button>
            </div>
        </div>

        <div class="buttons">
            <button class="action btn-save" onclick="saveConfig()">💾 Speichern</button>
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
        let savedFolder = '';

        async function init() {
            const res = await fetch('/api/init');
            const data = await res.json();
            
            document.getElementById('host').value = data.config.host || '';
            document.getElementById('port').value = data.config.port || 993;
            document.getElementById('user').value = data.config.user || '';
            document.getElementById('pass').value = data.config.pass || '';
            document.getElementById('subject').value = data.config.subject || '';
            savedFolder = data.config.moveFolder || '';

            const select = document.getElementById('printer');
            data.printers.forEach(p => {
                const opt = document.createElement('option');
                opt.value = p.name;
                opt.textContent = p.name;
                if (p.name === data.config.printer) opt.selected = true;
                select.appendChild(opt);
            });

            if (savedFolder) {
                const folderSelect = document.getElementById('moveFolder');
                const opt = document.createElement('option');
                opt.value = savedFolder;
                opt.textContent = savedFolder;
                opt.selected = true;
                folderSelect.appendChild(opt);
            }

            if (data.config.host && data.config.user && data.config.pass) {
                loadFolders(true);
            }
        }

        async function loadFolders(silent = false) {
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

            const currentSelection = document.getElementById('moveFolder').value || savedFolder;
            const folderSelect = document.getElementById('moveFolder');
            folderSelect.innerHTML = '<option value="">Im Posteingang belassen (nur als gelesen markieren)</option>';

            data.folders.forEach(f => {
                const opt = document.createElement('option');
                opt.value = f;
                opt.textContent = f;
                if (f === currentSelection) opt.selected = true;
                folderSelect.appendChild(opt);
            });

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
                moveFolder: document.getElementById('moveFolder').value
            };
        }

        function showStatus(msg, type) {
            const el = document.getElementById('status');
            el.textContent = msg;
            el.className = type;
        }

        async function saveConfig(silent = false) {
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
                div.innerHTML = \`
                    <input type="checkbox" class="mail-cb" value="\${mail.uid}" checked>
                    <div class="mail-info">
                        <div class="mail-subject">\${mail.subject}</div>
                        <div class="mail-meta">Von: \${mail.from} • \${mail.date}</div>
                        <div class="mail-pdfs">📎 \${mail.pdfs.join(', ')}</div>
                    </div>
                \`;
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
                document.getElementById('main-card').innerHTML = \`
                    <div class="done-screen">
                        <h2>✅ Alles erledigt!</h2>
                        <p>\${data.message}</p>
                        <button class="action" style="background: #1e293b; color: white; margin-top: 20px; width: 220px;" onclick="closeApp()">
                            ✖️ Fenster schließen
                        </button>
                    </div>
                \`;
            } else {
                showStatus(data.message, 'error');
            }
        }

        async function closeApp() {
            try {
                await fetch('/api/shutdown', { method: 'POST' });
            } catch (e) {}
            window.close();
        }

        init();
    </script>
</body>
</html>`);
        });

        const server = app.listen(0, '127.0.0.1', () => {
            const assignedPort = server.address().port;
            resolve(assignedPort);
        });
    });
}

if (require.main === module) {
    startServer().then(port => {
        console.log(`Server läuft auf http://127.0.0.1:${port}`);
    });
}

module.exports = { startServer };
