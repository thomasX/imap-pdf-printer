const { app, BrowserWindow, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { startServer } = require('./app.js');

let mainWindow;

app.whenReady().then(async () => {
    try {
        const iconPath = path.join(__dirname, 'icon.png');
        const windowOptions = {
            width: 620,
            height: 780,
            show: true, // Immer sofort anzeigen!
            autoHideMenuBar: true
        };

        // Icon nur setzen, wenn die Datei wirklich existiert
        if (fs.existsSync(iconPath)) {
            windowOptions.icon = iconPath;
        }

        mainWindow = new BrowserWindow(windowOptions);

        const port = await startServer({
            onShutdown: () => {
                if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
                app.quit();
            },
            getPrinters: async () => {
                if (!mainWindow || mainWindow.isDestroyed()) return [];
                return await mainWindow.webContents.getPrintersAsync();
            }
        });

        await mainWindow.loadURL(`http://127.0.0.1:${port}`);
    } catch (err) {
        dialog.showErrorBox('Startfehler', err.stack || err.message);
    }
});

app.on('window-all-closed', () => {
    app.quit();
});
